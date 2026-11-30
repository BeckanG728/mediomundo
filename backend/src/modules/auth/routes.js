'use strict';

const express = require('express');
const controller = require('./controller');

const router = express.Router();

router.post('/login', controller.login);
router.post('/logout', controller.logout);
router.get('/me', controller.me);
router.post('/password', controller.changePassword);

module.exports = router;
