'use strict';

const https = require('https');
const axios = require('axios');

const httpsAgent = new https.Agent({ minVersion: 'TLSv1.2' });

class PayPalClient {
  constructor() {
    this.mode = 'sandbox';
    this.clientId = '';
    this.clientSecret = '';
    this.token = null;
    this.tokenExpiresAt = 0;
  }

  configure(options = {}) {
    this.mode = options.mode === 'live' ? 'live' : 'sandbox';
    this.clientId = options.client_id || '';
    this.clientSecret = options.client_secret || '';
    this.token = null;
    this.tokenExpiresAt = 0;
  }

  _baseUrl() {
    return this.mode === 'live'
      ? 'https://api-m.paypal.com'
      : 'https://api-m.sandbox.paypal.com';
  }

  async _getAccessToken() {
    if (this.token && Date.now() < this.tokenExpiresAt) {
      return this.token;
    }
    const auth = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const response = await axios.post(
      `${this._baseUrl()}/v1/oauth2/token`,
      'grant_type=client_credentials',
      {
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        httpsAgent,
        timeout: 15000,
      }
    );
    this.token = response.data.access_token;
    const expiresInSec = Number(response.data.expires_in) || 300;
    this.tokenExpiresAt = Date.now() + Math.max(expiresInSec - 60, 30) * 1000;
    return this.token;
  }

  async _apiRequest(method, path, payload) {
    const token = await this._getAccessToken();
    const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
    const response = await axios({
      method,
      url: `${this._baseUrl()}${path}`,
      data,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      httpsAgent,
      timeout: 15000,
    });
    return response.data;
  }

  _wrapCallback(promise, cb) {
    if (typeof cb === 'function') {
      promise.then(res => cb(null, res)).catch(err => cb(err));
      return;
    }
    return promise;
  }

  get payment() {
    return {
      create: (payload, cb) =>
        this._wrapCallback(this._apiRequest('POST', '/v1/payments/payment', payload), cb),
      get: (paymentId, cb) =>
        this._wrapCallback(
          this._apiRequest('GET', `/v1/payments/payment/${encodeURIComponent(paymentId)}`),
          cb
        ),
      execute: (paymentId, payload, cb) =>
        this._wrapCallback(
          this._apiRequest('POST', `/v1/payments/payment/${encodeURIComponent(paymentId)}/execute`, payload),
          cb
        ),
    };
  }
}

module.exports = new PayPalClient();
