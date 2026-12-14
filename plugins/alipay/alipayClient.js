'use strict';

const crypto = require('crypto');
const https = require('https');
const axios = require('axios');
const moment = require('moment');

const httpsAgent = new https.Agent({ minVersion: 'TLSv1.2' });

class AlipayClient {
  constructor(options = {}) {
    this.appid = options.appid;
    this.notifyUrl = options.notifyUrl;
    this.merchantPrivateKey = options.merchantPrivateKey;
    this.alipayPublicKey = options.alipayPublicKey;
    this.gatewayUrl = options.gatewayUrl || 'https://openapi.alipay.com/gateway.do';
    this.signType = options.signType || 'RSA2';
  }

  _buildSignString(params, excludeSignType = false) {
    return Object.keys(params)
      .filter(k => {
        if (k === 'sign') { return false; }
        if (excludeSignType && k === 'sign_type') { return false; }
        const v = params[k];
        return v !== undefined && v !== null && v !== '';
      })
      .sort()
      .map(k => {
        const v = params[k];
        return `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`;
      })
      .join('&');
  }

  _sign(params) {
    const signStr = this._buildSignString(params, false);
    const algo = this.signType === 'RSA' ? 'RSA-SHA1' : 'RSA-SHA256';
    const signer = crypto.createSign(algo);
    signer.update(signStr, 'utf8');
    return signer.sign(this.merchantPrivateKey, 'base64');
  }

  verifyCallback(data) {
    if (!data || typeof data !== 'object' || !data.sign || !this.alipayPublicKey) {
      return false;
    }
    if (data.app_id && this.appid && String(data.app_id) !== String(this.appid)) {
      return false;
    }
    const signStr = this._buildSignString(data, true);
    const algo = data.sign_type === 'RSA' ? 'RSA-SHA1' : 'RSA-SHA256';
    try {
      const verifier = crypto.createVerify(algo);
      verifier.update(signStr, 'utf8');
      return verifier.verify(this.alipayPublicKey, String(data.sign), 'base64');
    } catch {
      return false;
    }
  }

  async _request(method, bizContent, extraParams = {}) {
    const params = {
      app_id: this.appid,
      method,
      format: 'JSON',
      charset: 'utf-8',
      sign_type: this.signType,
      timestamp: moment().format('YYYY-MM-DD HH:mm:ss'),
      version: '1.0',
      biz_content: JSON.stringify(bizContent),
      ...extraParams,
    };
    params.sign = this._sign(params);
    const body = new URLSearchParams(params).toString();
    const response = await axios.post(this.gatewayUrl, body, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
      },
      httpsAgent,
      timeout: 15000,
    });
    const responseKey = `${method.replace(/\./g, '_')}_response`;
    const data = response.data && response.data[responseKey];
    if (!data) {
      throw new Error(`Invalid Alipay response for ${method}`);
    }
    return data;
  }

  async createQRPay(options = {}) {
    const totalAmount = Number(options.totalAmount);
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      throw new Error('Invalid totalAmount');
    }
    const bizContent = {
      out_trade_no: options.tradeNo,
      subject: options.subject,
      total_amount: totalAmount.toFixed(2),
      body: options.body || options.subject,
      timeout_express: `${options.timeExpress || 10}m`,
    };
    const extra = {};
    if (this.notifyUrl) {
      extra.notify_url = this.notifyUrl;
    }
    const data = await this._request('alipay.trade.precreate', bizContent, extra);
    if (data.code !== '10000' || !data.qr_code) {
      throw new Error(data.sub_msg || data.msg || `Alipay precreate failed: ${data.code}`);
    }
    return data;
  }

  async checkInvoiceStatus(tradeNo) {
    return this._request('alipay.trade.query', {
      out_trade_no: tradeNo,
    });
  }

  async refund(tradeNo, options = {}) {
    const refundAmount = Number(options.refundAmount);
    const data = await this._request('alipay.trade.refund', {
      out_trade_no: tradeNo,
      refund_amount: refundAmount.toFixed(2),
      out_request_no: options.refundNo,
    });
    if (data.code !== '10000') {
      throw new Error(data.sub_msg || data.msg || `Alipay refund failed: ${data.code}`);
    }
    return data;
  }
}

module.exports = AlipayClient;
