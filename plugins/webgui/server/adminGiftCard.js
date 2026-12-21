const knex = appRequire('init/knex').knex;
const giftcard = appRequire('plugins/giftcard');
const user = appRequire('plugins/user/index');
const log4js = require('log4js');
const logger = log4js.getLogger('webgui');

exports.addGiftCard = async (req, resp) => {
  const count = Number(req.body.count);
  const orderId = Number(req.body.orderId);
  const comment = req.body.comment;
  if (!Number.isInteger(count) || count < 1 || count > 1000 || !Number.isInteger(orderId) || orderId <= 0) {
    resp.status(400).send('Invalid count or orderId');
    return;
  }
  try {
    const batchNumber = await giftcard.generateGiftCard(count, orderId, comment);
    resp.send({ batchNumber: batchNumber });
  } catch (err) {
    logger.error(`添加充值码失败：${err.toString()}`);
    resp.status(500).send('Failed to generate gift cards');
  }
};

exports.revokeBatch = async (req, resp) => {
  const batchNumber = Number(req.body.batchNumber);
  if (req.body.batchNumber != null && !Number.isNaN(batchNumber)) {
    try {
      await giftcard.revokeBatch(batchNumber);
      resp.send('success');
    } catch (err) {
      logger.error(`无法收回批次 ${batchNumber}：${err.toString()}`);
      resp.status(500).end();
    }
  } else {
    resp.status(400).end();
  }
};

exports.listBatch = async (req, res) => {
  try {
    res.send(await giftcard.listBatch());
  } catch (err) {
    logger.error(`无法列出充值码：${err.toString()}`);
    res.status(500).end();
  }
};

exports.getBatchDetails = async (req, resp) => {
  const batchNumber = Number(req.params.batchNumber);
  if (req.params.batchNumber != null && !Number.isNaN(batchNumber)) {
    try {
      const details = await giftcard.getBatchDetails(batchNumber);
      if (details != null)
        resp.send(details);
      else
        resp.status(404).end();
    } catch (err) {
      logger.error(`无法查询批次 ${batchNumber}：${err.toString()}`);
      resp.status(500).end();
    }
  } else {
    resp.status(400).end();
  }
};

exports.getOrders = async (req, res) => {
  try {
    const options = {};
    if(req.adminInfo.id === 1) {
      options.group = +req.query.group;
    } else {
      options.group = req.adminInfo.group;
    }
    options.page = +req.query.page;
    options.pageSize = +req.query.pageSize;
    options.start = req.query.start;
    options.end = req.query.end;
    const details = await giftcard.orderListAndPaging(options);
    res.send(details);
  } catch (err) {
    logger.error(err);
    res.status(500).end();
  }
};

exports.getUserOrders = async (req, res) => {
  try {
    const userId = +req.params.userId;
    if (req.adminInfo && req.adminInfo.id !== 1) {
      const targetUser = await user.getOne(userId);
      if (!targetUser || targetUser.group !== req.adminInfo.group) {
        return res.status(403).end();
      }
    }
    const details = await giftcard.getUserOrders(userId);
    res.send(details);
  } catch (err) {
    logger.error(err);
    res.status(500).end();
  }
};

exports.useGiftCardForUser = async (req, res) => {
  try {
    const password = req.body.password;
    const userId = +req.body.userId;
    const accountId = req.body.accountId ? +req.body.accountId : null;
    const result = await giftcard.processOrder(userId, accountId, password);
    res.send(result);
  } catch (err) {
    logger.error(err);
    res.status(500).end();
  }
};
