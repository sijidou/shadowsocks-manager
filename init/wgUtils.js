'use strict';

const crypto = require('crypto');

const generateKeyPair = () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519', {
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
  });
  const pubRaw = Buffer.from(publicKey).subarray(-32);
  const privRaw = Buffer.from(privateKey).subarray(-32);
  return {
    publicKey: pubRaw.toString('base64'),
    privateKey: privRaw.toString('base64'),
  };
};

const generateKeyPairString = () => {
  const { publicKey, privateKey } = generateKeyPair();
  return `${publicKey}:${privateKey}`;
};

module.exports = {
  generateKeyPair,
  generateKeyPairString,
};
