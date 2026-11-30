'use strict';

const express = require('express');
const controller = require('./controller');

const router = express.Router();

router.get('/', controller.list);
router.post('/', controller.create);
router.get('/:id', controller.getById);
router.patch('/:id', controller.update);
router.put('/:id/areas', controller.setAreas);
router.post('/:id/reset-password', controller.resetPassword);

module.exports = router;
