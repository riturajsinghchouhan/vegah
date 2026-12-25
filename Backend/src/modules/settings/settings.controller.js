import * as settingsService from './settings.service.js';
import { sendSuccess } from '../../utils/response.js';
import * as depositPayLater from './depositPayLater.js';
import * as swapAccess from './swapAccess.js';
import * as paymentGateway from './paymentGateway.js';

export const getSettings = async (req, res, next) => {
  try {
    const settings = await settingsService.getSettings(req.query.category);
    // So the Payments tab can grey out a gateway whose credentials are missing.
    settings.paymentGatewayStatus = paymentGateway.availability();
    sendSuccess(res, 200, 'Settings fetched successfully', settings);
  } catch (error) {
    next(error);
  }
};

export const getPublicSettings = async (req, res, next) => {
  try {
    const settings = await settingsService.getSettings();
    const publicSettings = {
      termsContent: settings.termsContent || 'Terms and Conditions not yet updated.',
      privacyContent: settings.privacyContent || 'Privacy Policy not yet updated.',
      supportContent: settings.supportContent || 'Support information not yet updated.',
      // Tax & fee configuration from Admin Tax & Billing
      gstRate: Number(settings.gstRate ?? 18),
      platformFee: Number(settings.platformFee ?? 20),
      serviceCharge: Number(settings.serviceCharge ?? 5),
      cancellationFee: Number(settings.cancellationFee ?? 100),
      batteryPackageSingle: Number(settings.batteryPackageSingle ?? 50),
      batteryPackageUnlimited: Number(settings.batteryPackageUnlimited ?? 150),
      // Whether the checkout and extension screens may offer "pay cash at the
      // hub". Absent means on, so an install that never touched the switch
      // keeps offering it. The server enforces this too -- this is only so the
      // rider is not shown an option that would be refused.
      codEnabled: !(settings.codEnabled === false || settings.codEnabled === 'false'),
      // Whether checkout may offer "pay the rent now, the deposit later", and
      // how many days after pickup the deposit is then due. Absent means off.
      depositPayLaterEnabled: settings[depositPayLater.ENABLED_KEY] === true
        || settings[depositPayLater.ENABLED_KEY] === 'true',
      depositPayLaterDays: depositPayLater.toDays(settings[depositPayLater.DAYS_KEY]),
    };
    sendSuccess(res, 200, 'Public settings fetched successfully', publicSettings);
  } catch (error) {
    next(error);
  }
};

export const updateSettings = async (req, res, next) => {
  try {
    const category = req.query.category;
    const updated = await settingsService.updateSettings(req.body, req.user?._id, category);
    sendSuccess(res, 200, 'Settings updated successfully', updated);
  } catch (error) {
    next(error);
  }
};

export const getSwapAccess = async (req, res, next) => {
  try {
    const users = await swapAccess.listBlockedUsers();
    sendSuccess(res, 200, 'Swap access fetched successfully', { blockedUsers: users });
  } catch (error) {
    next(error);
  }
};

export const updateSwapAccess = async (req, res, next) => {
  try {
    const allowed = !(req.body?.allowed === false || req.body?.allowed === 'false');
    const result = await swapAccess.setSwapAllowed(req.params.userId, allowed, req.user?._id);
    sendSuccess(res, 200, allowed ? 'Battery swap turned on' : 'Battery swap turned off', result);
  } catch (error) {
    next(error);
  }
};
