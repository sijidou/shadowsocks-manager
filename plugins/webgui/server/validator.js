'use strict';

const { body, query, param, validationResult } = require('express-validator');

module.exports = function validatorMiddleware(req, res, next) {
  const chains = [];
  req.checkBody = (field, message) => {
    const chain = body(field, message);
    chains.push(chain);
    return chain;
  };
  req.checkQuery = (field, message) => {
    const chain = query(field, message);
    chains.push(chain);
    return chain;
  };
  req.checkParams = (field, message) => {
    const chain = param(field, message);
    chains.push(chain);
    return chain;
  };
  req.getValidationResult = async () => {
    for (const chain of chains) {
      await chain.run(req);
    }
    return validationResult(req);
  };
  next();
};
