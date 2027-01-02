import express from 'express';
import * as subAdminsService from './subAdmins.service.js';
import * as subAdminsValidation from './subAdmins.validation.js';
import validate from '../../middleware/validate.js';
import { sendSuccess } from '../../utils/response.js';

// Mounted under /api/admin, behind that router's ADMIN / SUPER_ADMIN check.
const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    sendSuccess(res, 200, 'Sub admins fetched', await subAdminsService.listSubAdmins());
  } catch (error) {
    next(error);
  }
});

router.post('/', validate(subAdminsValidation.createSchema), async (req, res, next) => {
  try {
    sendSuccess(res, 201, 'Sub admin created', await subAdminsService.createSubAdmin(req.body, req.user.id));
  } catch (error) {
    next(error);
  }
});

router.patch('/:id', validate(subAdminsValidation.updateSchema), async (req, res, next) => {
  try {
    sendSuccess(res, 200, 'Sub admin updated', await subAdminsService.updateSubAdmin(req.params.id, req.body));
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', validate(subAdminsValidation.idSchema), async (req, res, next) => {
  try {
    await subAdminsService.deleteSubAdmin(req.params.id);
    sendSuccess(res, 200, 'Sub admin deleted');
  } catch (error) {
    next(error);
  }
});

export default router;
