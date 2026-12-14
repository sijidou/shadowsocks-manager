const crypto = require('crypto');
const https = require('https');
const axios = require('axios');
const OAuth = require('oauth-1.0a');
const querystring = require('querystring');

const httpsAgent = new https.Agent({ minVersion: 'TLSv1.2' });

const TW_REQ_TOKEN_URL = 'https://api.twitter.com/oauth/request_token';
const TW_AUTH_URL = 'https://api.twitter.com/oauth/authenticate';
const TW_ACCESS_TOKEN_URL = 'https://api.twitter.com/oauth/access_token';

class LoginWithTwitter {
  constructor (opts) {

    if (!opts.consumerKey || typeof opts.consumerKey !== 'string') {
      throw new Error('Invalid or missing `consumerKey` option');
    }
    if (!opts.consumerSecret || typeof opts.consumerSecret !== 'string') {
      throw new Error('Invalid or missing `consumerSecret` option');
    }
    if (!opts.callbackUrl || typeof opts.callbackUrl !== 'string') {
      throw new Error('Invalid or missing `callbackUrl` option');
    }

    this.consumerKey = opts.consumerKey;
    this.consumerSecret = opts.consumerSecret;
    this.callbackUrl = opts.callbackUrl;

    this._oauth = OAuth({
      consumer: {
        key: this.consumerKey,
        secret: this.consumerSecret
      },
      signature_method: 'HMAC-SHA1',
      hash_function: (baseString, key) => {
        return crypto.createHmac('sha1', key).update(baseString).digest('base64');
      }
    });
  }

  login () {
    const requestData = {
      url: TW_REQ_TOKEN_URL,
      method: 'POST',
      data: {
        oauth_callback: this.callbackUrl
      }
    };

    return axios({
      url: requestData.url,
      method: requestData.method,
      data: new URLSearchParams(requestData.data).toString(),
      headers: {
        ...this._oauth.toHeader(this._oauth.authorize(requestData)),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      responseType: 'text',
      httpsAgent,
      timeout: 15000,
    }).then(response => {
      const {
        oauth_token: token,
        oauth_token_secret: tokenSecret,
        oauth_callback_confirmed: callbackConfirmed
      } = querystring.parse(String(response.data));

      if (callbackConfirmed !== 'true') {
        throw new Error('Missing `oauth_callback_confirmed` parameter in response');
      }

      const url = `${TW_AUTH_URL}?${querystring.stringify({ oauth_token: token })}`;

      return { tokenSecret, url };
    });
  }

  callback (params, tokenSecret) {
    const {
      oauth_token: token,
      oauth_verifier: verifier
    } = params;

    if (typeof params.denied === 'string' && params.denied.length > 0) {
      const err = new Error('User denied login permission');
      err.code = 'USER_DENIED';
      return Promise.reject(err);
    }
    if (typeof params.oauth_token !== 'string' || params.oauth_token.length === 0) {
      return Promise.reject(new Error('Invalid or missing `oauth_token` parameter for login callback'));
    }
    if (typeof params.oauth_verifier !== 'string' || params.oauth_verifier.length === 0) {
      return Promise.reject(new Error('Invalid or missing `oauth_verifier` parameter for login callback'));
    }
    if (typeof tokenSecret !== 'string' || tokenSecret.length === 0) {
      return Promise.reject(new Error('Invalid or missing `tokenSecret` argument for login callback'));
    }

    const requestData = {
      url: TW_ACCESS_TOKEN_URL,
      method: 'POST',
      data: {
        oauth_token: token,
        oauth_token_secret: tokenSecret,
        oauth_verifier: verifier
      }
    };

    return axios({
      url: requestData.url,
      method: requestData.method,
      data: new URLSearchParams(requestData.data).toString(),
      headers: {
        ...this._oauth.toHeader(this._oauth.authorize(requestData)),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      responseType: 'text',
      httpsAgent,
      timeout: 15000,
    }).then(response => {
      const {
        oauth_token: userToken,
        oauth_token_secret: userTokenSecret,
        screen_name: userName,
        user_id: userId
      } = querystring.parse(String(response.data));

      return {
        userName,
        userId,
        userToken,
        userTokenSecret
      };
    });
  }

  userInfo (params) {
    const {
      userToken: token,
      userTokenSecret: secret,
    } = params;
    if (typeof params.denied === 'string' && params.denied.length > 0) {
      const err = new Error('User denied login permission');
      err.code = 'USER_DENIED';
      return Promise.reject(err);
    }
    if (typeof params.userToken !== 'string' || params.userToken.length === 0) {
      return Promise.reject(new Error('Invalid or missing `oauth_token` parameter for login callback'));
    }
    if (typeof params.userTokenSecret !== 'string' || params.userTokenSecret.length === 0) {
      return Promise.reject(new Error('Invalid or missing `oauth_verifier` parameter for login callback'));
    }

    const requestData = {
      url: 'https://api.twitter.com/1.1/account/verify_credentials.json?skip_status=true&include_email=true&include_entities=false',
      method: 'GET',
    };
    const tokenInfo = {
      key: token,
      secret,
    };
    const headers = this._oauth.toHeader(this._oauth.authorize(requestData, tokenInfo));
    return axios({
      url: requestData.url,
      method: requestData.method,
      headers,
      httpsAgent,
      timeout: 15000,
    }).then(res => res.data);
  }

}

module.exports = LoginWithTwitter;
