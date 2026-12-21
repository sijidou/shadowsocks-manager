const log4js = require('log4js');
const logger = log4js.getLogger('email');

const nodemailer = require('nodemailer');
const FormData = require('form-data');
const axios = require('axios');
const https = require('https');
const crypto = require('crypto');
const config = appRequire('services/config').all();
const knex = appRequire('init/knex').knex;
const isInBlackList = appRequire('plugins/email/blackList').isInBlackList;

const MAILGUN_REGIONS = {
  us: 'https://api.mailgun.net',
  eu: 'https://api.eu.mailgun.net',
  au: 'https://api.au.mailgun.net',
};

const mailgunHttpsAgent = new https.Agent({ minVersion: 'TLSv1.2' });

const formatFromAddress = (emailCfg = {}, fallbackEmail = '') => {
  const rawFrom = String(emailCfg.from || '').trim();
  if (rawFrom && rawFrom.includes('<') && rawFrom.includes('>')) {
    return rawFrom;
  }
  const addr = String(rawFrom || emailCfg.email || emailCfg.username || fallbackEmail || '').trim();
  const displayName = String(emailCfg.name || '').trim();
  if (!displayName) {
    return addr;
  }
  return `"${displayName.replace(/["\\]/g, '\\$&')}" <${addr}>`;
};

const toYesNo = val => {
  if (typeof val === 'boolean') {
    return val ? 'yes' : 'no';
  }
  if (typeof val === 'string' && val.trim()) {
    return val.trim();
  }
  return null;
};

const resolveMailgunConfig = (emailCfg = {}) => {
  const apiKey = String(emailCfg.apiKey || '').trim();
  const region = String(emailCfg.region || 'us').trim().toLowerCase();
  const rawBase = String(emailCfg.baseUrl || emailCfg.endpoint || emailCfg.host || '').trim();

  if (!rawBase && !MAILGUN_REGIONS[region]) {
    throw new Error(`Invalid Mailgun region: ${region} (expected 'us', 'eu', or 'au')`);
  }

  let domain = String(emailCfg.domain || '').trim().replace(/^\/+|\/+$/g, '');
  if (domain.includes('@')) {
    domain = domain.split('@').slice(-1)[0].trim();
  }

  let apiOrigin;
  if (rawBase) {
    const withScheme = /^https?:\/\//i.test(rawBase) ? rawBase : `https://${rawBase}`;
    const u = new URL(withScheme);
    apiOrigin = u.origin;
    const segments = u.pathname.split('/').filter(Boolean);
    if (segments.length && (segments[segments.length - 1] === 'messages' || segments[segments.length - 1] === 'messages.mime')) {
      segments.pop();
    }
    if (segments[0] === 'v3' && segments[1]) {
      if (!domain) {
        domain = decodeURIComponent(segments[1]);
      }
    } else if (segments.length === 1 && segments[0] !== 'v3' && segments[0].includes('.')) {
      if (!domain) {
        domain = decodeURIComponent(segments[0]);
      }
    }
  } else {
    apiOrigin = MAILGUN_REGIONS[region];
  }

  if (!domain) {
    throw new Error('Mailgun configuration requires plugins.email.domain (e.g. "mg.example.com") or legacy baseUrl');
  }
  if (!apiKey) {
    throw new Error('Mailgun configuration requires plugins.email.apiKey');
  }

  const messagesUrl = `${apiOrigin}/v3/${encodeURIComponent(domain)}/messages`;
  const senderEmail = String(
    emailCfg.email ||
    (emailCfg.from && !String(emailCfg.from).includes('<') ? emailCfg.from : '') ||
    `noreply@${domain}`
  ).trim();
  const from = formatFromAddress(emailCfg, senderEmail);
  const timeout = Number(emailCfg.timeout) > 0 ? Number(emailCfg.timeout) : 15000;

  return {
    apiKey,
    domain,
    region,
    apiOrigin,
    messagesUrl,
    senderEmail,
    from,
    timeout,
    tracking: emailCfg.tracking,
    trackingClicks: emailCfg.trackingClicks,
    trackingOpens: emailCfg.trackingOpens,
    requireTls: emailCfg.requireTls,
    skipVerification: emailCfg.skipVerification,
    testMode: emailCfg.testMode,
    tag: emailCfg.tag,
    replyTo: emailCfg.replyTo,
    sendingIp: emailCfg.sendingIp,
    sendingIpPool: emailCfg.sendingIpPool,
    deliverWithin: emailCfg.deliverWithin,
  };
};

const createMailgunTransporter = (emailCfg = {}) => {
  const mg = resolveMailgunConfig(emailCfg);
  const authHeader = 'Basic ' + Buffer.from(`api:${mg.apiKey}`, 'utf8').toString('base64');

  return {
    mailgunConfig: mg,
    sendMail: (options, cb) => {
      const form = new FormData();
      form.append('from', options.from || mg.from);
      form.append('to', options.to);
      form.append('subject', options.subject || '');
      form.append('text', options.text || '');
      if (options.html) {
        form.append('html', options.html);
      }

      const replyTo = options.replyTo || mg.replyTo;
      if (replyTo) {
        form.append('h:Reply-To', String(replyTo));
      }
      const tag = options.tag || mg.tag;
      if (Array.isArray(tag)) {
        tag.filter(Boolean).forEach(t => form.append('o:tag', String(t)));
      } else if (tag) {
        form.append('o:tag', String(tag));
      }

      const tracking = toYesNo(mg.tracking);
      if (tracking) { form.append('o:tracking', tracking); }
      const trackingClicks = toYesNo(mg.trackingClicks);
      if (trackingClicks) { form.append('o:tracking-clicks', trackingClicks); }
      const trackingOpens = toYesNo(mg.trackingOpens);
      if (trackingOpens) { form.append('o:tracking-opens', trackingOpens); }
      const requireTls = toYesNo(mg.requireTls);
      if (requireTls) { form.append('o:require-tls', requireTls); }
      const skipVerification = toYesNo(mg.skipVerification);
      if (skipVerification) { form.append('o:skip-verification', skipVerification); }
      if (mg.testMode === true || mg.testMode === 'yes') {
        form.append('o:testmode', 'yes');
      }
      if (mg.sendingIp) {
        form.append('o:sending-ip', String(mg.sendingIp));
      }
      if (mg.sendingIpPool) {
        form.append('o:sending-ip-pool', String(mg.sendingIpPool));
      }
      if (mg.deliverWithin) {
        form.append('o:deliver-within', String(mg.deliverWithin));
      }

      axios({
        url: mg.messagesUrl,
        method: 'POST',
        headers: {
          ...form.getHeaders(),
          Authorization: authHeader,
        },
        data: form,
        timeout: mg.timeout,
        ...(mg.messagesUrl.startsWith('https://') ? { httpsAgent: mailgunHttpsAgent } : {}),
      }).then(res => {
        cb(null, res.data);
      }).catch(err => {
        const status = err.response && err.response.status;
        const apiMsg = (err.response && err.response.data && (err.response.data.message || err.response.data.error)) || err.message;
        let hint = '';
        if (status === 401) {
          hint = ' (check apiKey and region us/eu match)';
        } else if (status === 403) {
          hint = ' (check domain verification, Sending API Key permissions, or Sandbox authorized recipients)';
        } else if (status === 404) {
          hint = ` (check domain "${mg.domain}" and region "${mg.region}")`;
        }
        const diagMsg = `Mailgun API error${status ? ` [${status}]` : ''}: ${apiMsg}${hint}`;
        logger.error(diagMsg);
        cb(new Error(diagMsg));
      });
    },
  };
};

let emailConfig;
let transporter;
const rawEmailPluginCfg = (config.plugins && config.plugins.email) || {};

if (!rawEmailPluginCfg.type) {
  rawEmailPluginCfg.type = 'smtp';
}
if (rawEmailPluginCfg.type === 'smtp') {
  emailConfig = {
    host: rawEmailPluginCfg.host,
    port: rawEmailPluginCfg.port || 465,
    secure: rawEmailPluginCfg.hasOwnProperty('secure') ? rawEmailPluginCfg.secure : true,
    auth: {
      user: rawEmailPluginCfg.username,
      pass: rawEmailPluginCfg.password,
    },
    tls: {
      rejectUnauthorized: !rawEmailPluginCfg.allowUnauthorizedTls,
      minVersion: 'TLSv1.2',
    },
    proxy: rawEmailPluginCfg.proxy || '',
  };
  transporter = nodemailer.createTransport(emailConfig);
  if (rawEmailPluginCfg.proxy && rawEmailPluginCfg.proxy.indexOf('socks') >= 0) {
    transporter.set('proxy_socks_module', require('socks'));
  }
} else if (rawEmailPluginCfg.type === 'mailgun') {
  transporter = createMailgunTransporter(rawEmailPluginCfg);
  emailConfig = transporter.mailgunConfig;
  if (!rawEmailPluginCfg.email && !rawEmailPluginCfg.from) {
    rawEmailPluginCfg.email = transporter.mailgunConfig.senderEmail;
  }
} else if (rawEmailPluginCfg.type === 'sendgrid') {
  emailConfig = {
    apiKey: rawEmailPluginCfg.apiKey,
  };
  const uri = 'https://api.sendgrid.com/v3/mail/send';
  transporter = {};
  transporter.sendMail = (options, cb) => {
    const senderAddr = String(rawEmailPluginCfg.email || rawEmailPluginCfg.username || '').trim();
    const senderName = String(rawEmailPluginCfg.name || '').trim();
    axios({
      url: uri,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${emailConfig.apiKey}`,
      },
      data: {
        personalizations: [
          {
            to: [{
              email: options.to,
            }]
          }
        ],
        from: {
          email: senderAddr || options.from,
          ...(senderName ? { name: senderName } : {}),
        },
        subject: options.subject,
        content: [{
          type: 'text/plain',
          value: options.text,
        }]
      },
    }).then(() => {
      cb(null);
    }).catch(err => {
      cb(err);
    });
  };
}

const sendMail = async (to, subject, text, options = {}) => {
  if(isInBlackList(to)) {
    logger.error('Email in black list: ' + to);
    return Promise.reject('email in black list');
  }
  const fromHeader = formatFromAddress(rawEmailPluginCfg);
  const send = (to, subject, text) => {
    return new Promise((resolve, reject) => {
      transporter.sendMail({
        from: fromHeader,
        to,
        subject,
        text,
      }, (error, info) => {
        if(error) {
          return reject(error);
        }
        return resolve(info);
      });
    });
  };
  const checkLimit = async (ip = '', session = '') => {
    let ipNumber = await knex('email')
    .where({ ip })
    .whereBetween('time', [Date.now() - 3600 * 1000, Date.now()])
    .count('time as count').then(success => success[0].count);
    let sessionNumber = await knex('email')
    .where({ session })
    .whereBetween('time', [Date.now() - 3600 * 1000, Date.now()])
    .count('time as count').then(success => success[0].count);
    if(ip === '127.0.0.1' || !ip) { ipNumber = 0; }
    if(!session) { sessionNumber = 0; }
    return ipNumber + sessionNumber;
  };
  const number = await checkLimit(options.ip, options.session);
  if(number >= 40) { return Promise.reject('send email out of limit'); }
  await send(to, subject, text);
  await knex('email').insert({
    to,
    subject,
    text,
    type: options.type,
    remark: options.remark,
    ip: options.ip,
    session: options.session,
    time: Date.now(),
  });
  return;
};

const sendCode = async (to, subject = 'subject', text, options = {}) => {
  const sendEmailTime = 10;
  try {
    const findEmail = await knex('email').select(['remark']).where({
      to,
      type: 'code',
    }).whereBetween('time', [Date.now() - sendEmailTime * 60 * 1000, Date.now()]);
    if(findEmail.length > 0) {
      return findEmail[0].remark;
    }
    const code = String(crypto.randomInt(100000, 1000000));
    if(text.indexOf('${code}') >= 0) {
      text = text.replace(/\$\{code\}/g, '[ ' + code + ' ]');
    } else {
      text += '\n[ ' + code + ' ]';
    }
    await sendMail(to, subject, text, {
      type: 'code',
      remark: code,
      ip: options.ip,
      session: options.session,
    });
    logger.info(`[${ to }] Verification code sent`);
    return code;
  } catch (err) {
    logger.error(`Send code fail: ${ err }`);
    return Promise.reject(err);
  }
};

const checkCode = async (email, code) => {
  logger.info(`[${ email }] Checking verification code`);
  const sendEmailTime = 10;
  try {
    const now = Date.now();
    const updated = await knex('email').where({
      to: email,
      remark: String(code || ''),
      type: 'code',
    }).whereBetween('time', [now - sendEmailTime * 60 * 1000, now]).update({
      type: 'code_used',
    });
    if(!updated) {
      throw new Error('Email or code not found');
    }
  } catch(err) {
    logger.error(`Check code fail: ${ err }`);
    return Promise.reject(err);
  }
};

exports.checkCode = checkCode;
exports.sendCode = sendCode;
exports.sendMail = sendMail;
exports.resolveMailgunConfig = resolveMailgunConfig;
exports.formatFromAddress = formatFromAddress;
exports.createMailgunTransporter = createMailgunTransporter;
