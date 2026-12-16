import express from 'express';
import authenticate from '../../middleware/authenticate.js';
import authorize from '../../middleware/authorize.js';
import * as settingsController from './settings.controller.js';

const router = express.Router();

router.get('/public', settingsController.getPublicSettings);
router.get('/', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), settingsController.getSettings);
router.put('/', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), settingsController.updateSettings);

// Per-rider battery swap switch (Admin > Settings > Battery Swap)
router.get('/swap-access', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), settingsController.getSwapAccess);
router.put('/swap-access/:userId', authenticate, authorize('ADMIN', 'SUPER_ADMIN'), settingsController.updateSwapAccess);

export default router;
