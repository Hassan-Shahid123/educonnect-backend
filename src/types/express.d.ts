import 'express-serve-static-core';
import type { AuthContext } from '../middleware/auth.middleware.js';
import type { CommunityContext } from '../modules/communities/community.service.js';

declare module 'express-serve-static-core' {
  interface Locals {
    auth?: AuthContext;
    community?: CommunityContext;
    validated?: {
      body?: unknown;
      query?: unknown;
      params?: unknown;
    };
  }
}
