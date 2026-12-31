import { getEnv } from '../utils/get-env';

const appConfig = {
  port: parseInt(getEnv('PORT', '4100'), 10),
  jwtSecret: getEnv('JWT_SECRET', ''),
  nodeEnv: getEnv('NODE_ENV', 'development'),
  frontendUrl: getEnv('FRONTEND_URL', 'http://localhost:3000'),
  elearnLinkSecret: getEnv('ELEARN_LINK_SECRET', ''),
};

export default appConfig;
