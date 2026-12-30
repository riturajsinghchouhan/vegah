import dotenv from 'dotenv';
import Joi from 'joi';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables from .env file (points to Backend/.env)
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const envSchema = Joi.object({
  PORT: Joi.number().default(5000),
  SOCKET_PORT: Joi.number().default(5001),
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  TZ: Joi.string().default('Asia/Kolkata'),
  
  MONGODB_URI: Joi.string().required(),
  
  JWT_ACCESS_SECRET: Joi.string().required(),
  JWT_ACCESS_EXPIRES: Joi.string().default('7d'),
  JWT_REFRESH_SECRET: Joi.string().required(),
  JWT_REFRESH_EXPIRES: Joi.string().default('30d'),
  
  FRONTEND_URL: Joi.string().uri().required(),
  
  REDIS_ENABLED: Joi.boolean().default(true),
  REDIS_URL: Joi.string().required(),
  BULLMQ_ENABLED: Joi.boolean().default(true),
  
  RATE_LIMIT_ENABLED: Joi.boolean().default(true),
  RATE_LIMIT_WINDOW: Joi.number().default(15),
  RATE_LIMIT_MAX: Joi.number().default(3500),
  AUTH_RATE_LIMIT_WINDOW: Joi.number().default(15),
  AUTH_RATE_LIMIT_MAX: Joi.number().default(30),
  
  CLOUDINARY_CLOUD_NAME: Joi.string().allow(''),
  CLOUDINARY_API_KEY: Joi.string().allow(''),
  CLOUDINARY_API_SECRET: Joi.string().allow(''),
  UPLOAD_PATH: Joi.string().default('uploads/'),
  
  EMAIL_HOST: Joi.string().allow(''),
  EMAIL_PORT: Joi.number().default(587),
  EMAIL_USER: Joi.string().allow(''),
  EMAIL_PASS: Joi.string().allow(''),
  EMAIL_FROM: Joi.string().allow(''),
  
  GOOGLE_MAPS_API_KEY: Joi.string().allow(''),
  
  RAZORPAY_KEY_ID: Joi.string().allow(''),
  RAZORPAY_KEY_SECRET: Joi.string().allow(''),
  RAZORPAY_WEBHOOK_SECRET: Joi.string().allow(''),
  
  USE_DEFAULT_OTP: Joi.boolean().default(true),
  SMS_PROVIDER: Joi.string().valid('msg91', 'smshub').default('smshub'),
  MSG91_AUTH_KEY: Joi.string().allow(''),
  MSG91_TEMPLATE_ID: Joi.string().allow(''),
  SMSHUB_API_KEY: Joi.string().allow(''),
  SMSHUB_SENDER_ID: Joi.string().allow(''),
  SMSHUB_TEMPLATE_ID: Joi.string().allow(''),
  SMSHUB_ENTITY_ID: Joi.string().allow(''),
  // Cloudflare Worker relay address; empty = call SMS India Hub directly
  SMS_INDIA_HUB_URL: Joi.string().trim().uri({ scheme: ['http', 'https'] }).allow(''),
  
  OTP_EXPIRY_MINUTES: Joi.number().default(10),
  OTP_EXPIRY_SECONDS: Joi.number().default(300),
  OTP_MAX_ATTEMPTS: Joi.number().default(3),
  OTP_RATE_LIMIT: Joi.number().default(3),
  OTP_RATE_WINDOW: Joi.number().default(600),
  
  ADMIN_REGISTRATION_CODE: Joi.string().required(),
  ADMIN_NOTIFICATION_EMAILS: Joi.string().allow(''),
  
  SOCKET_CORS_ORIGIN: Joi.string().uri().allow(''),
  
  FIREBASE_SERVICE_ACCOUNT: Joi.string().allow(''),
  VITE_FIREBASE_DATABASE_URL: Joi.string().allow(''),
  
  PASSWORD_RESET_OTP_EXPIRY_MINUTES: Joi.number().default(10),
  PASSWORD_RESET_MAX_ATTEMPTS: Joi.number().default(5),
  PASSWORD_RESET_TOKEN_EXPIRY_MINUTES: Joi.number().default(30),

  // Electica Partner API
  ELECTICA_BASE_URL: Joi.string().uri().default('https://bss.electica.in/api/partner'),
  ELECTICA_API_KEY: Joi.string().allow(''),
  ELECTICA_WRITE_KEY: Joi.string().allow(''),
  ELECTICA_STATION_ID: Joi.string().default('BLR001'),
  SWAP_PROXIMITY_RADIUS_METERS: Joi.number().default(100),

  // Zoho Books. The data centre decides both hosts, so an India account must
  // use accounts.zoho.in with zohoapis.in -- tokens are not valid across DCs.
  ZOHO_ENABLED: Joi.boolean().default(false),
  ZOHO_ACCOUNTS_URL: Joi.string().uri().default('https://accounts.zoho.in'),
  ZOHO_API_BASE_URL: Joi.string().uri().default('https://www.zohoapis.in/books/v3'),
  ZOHO_CLIENT_ID: Joi.string().allow(''),
  ZOHO_CLIENT_SECRET: Joi.string().allow(''),
  ZOHO_REFRESH_TOKEN: Joi.string().allow(''),
  ZOHO_ORGANIZATION_ID: Joi.string().allow(''),

  // Zoho Payments, the checkout gateway (Admin > Settings > Payments picks it
  // over Razorpay). It may share the Zoho Books self client: the client id and
  // secret fall back to ZOHO_CLIENT_ID / ZOHO_CLIENT_SECRET when left empty,
  // but the refresh token must be its own, minted with the ZohoPay scopes.
  ZOHO_PAY_ENABLED: Joi.boolean().default(false),
  ZOHO_PAY_ACCOUNTS_URL: Joi.string().uri().allow(''),
  ZOHO_PAY_API_BASE_URL: Joi.string().uri().default('https://payments.zoho.in/api/v1'),
  ZOHO_PAY_ACCOUNT_ID: Joi.string().allow(''),
  ZOHO_PAY_API_KEY: Joi.string().allow(''),
  ZOHO_PAY_CLIENT_ID: Joi.string().allow(''),
  ZOHO_PAY_CLIENT_SECRET: Joi.string().allow(''),
  ZOHO_PAY_REFRESH_TOKEN: Joi.string().allow(''),
  ZOHO_PAY_WEBHOOK_SIGNING_KEY: Joi.string().allow(''),
}).unknown(true);

const { error, value: envVars } = envSchema.validate(process.env);

if (error) {
  throw new Error(`Config validation error: ${error.message}`);
}

export default envVars;
