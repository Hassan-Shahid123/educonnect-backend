/** Central plain-language English messages for API responses (NFR-45, EIR-7). */
export const MESSAGES = {
  VALIDATION_FAILED: 'Please check the highlighted fields and try again.',
  BAD_REQUEST: 'The request could not be processed. Please check your input.',
  UNAUTHORIZED: 'Please log in to continue.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  ROUTE_NOT_FOUND: 'The requested resource was not found.',
  CONFLICT: 'This record conflicts with existing data.',
  TOO_MANY_REQUESTS: 'Too many requests. Please wait a moment and try again.',
  SERVICE_UNAVAILABLE: 'A required service is temporarily unavailable. Please try again later.',
  INTERNAL_ERROR: 'Something went wrong on our end. Please try again later.',
  INVALID_CREDENTIALS: 'Invalid email or password.',
  LOGIN_LOCKED_OUT: 'Too many failed login attempts. Please try again in 15 minutes.',
  ACCOUNT_SUSPENDED: 'Your account has been suspended. Please contact an administrator.',
  INVALID_REGISTRATION_ROLE: 'Role must be either student or peer_mentor.',
} as const;
