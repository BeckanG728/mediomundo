'use strict';

const express = require('express');
const health = require('./health');
const auth = require('../modules/auth/routes');
const users = require('../modules/users/routes');
const roles = require('../modules/roles/routes');
const areas = require('../modules/areas/routes');
const audit = require('../modules/audit/routes');
const procedures = require('../modules/procedures/routes');
const records = require('../modules/records/routes');
const { treasuryRouter } = require('../modules/treasury/routes');
const incidents = require('../modules/security/routes');
const reports = require('../modules/reports/routes');

const router = express.Router();

router.use(health);
router.use('/auth', auth);
router.use('/users', users);
router.use('/roles', roles);
router.use('/areas', areas);
router.use('/audit', audit);
router.use('/procedures', procedures);
router.use('/records', records);
router.use('/treasury', treasuryRouter);
router.use('/incidents', incidents);
router.use('/reports', reports);

module.exports = router;
