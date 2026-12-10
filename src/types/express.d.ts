import 'express-serve-static-core';
import type { AuthContext } from '../middleware/auth.middleware.js';

declare module 'express-serve-static-core' {
  interface Locals {
    auth?: AuthContext;
    validated?: {
      body?: unknown;
      query?: unknown;
      params?: unknown;
    };
  }
}
