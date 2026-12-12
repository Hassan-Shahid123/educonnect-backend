import type { Express } from 'express';
import request from 'supertest';

export function extractCookieHeader(res: request.Response): string {
  const setCookie = res.headers['set-cookie'];
  if (!setCookie) {
    return '';
  }
  const cookies = Array.isArray(setCookie) ? setCookie : [setCookie];
  return cookies
    .map((cookie) => cookie.split(';')[0]?.trim())
    .filter((pair): pair is string => Boolean(pair))
    .join('; ');
}

export async function signUpAndGetCookie(
  app: Express,
  payload: {
    name: string;
    email: string;
    password: string;
    role?: string;
  },
) {
  const res = await request(app).post('/api/v1/auth/sign-up/email').send(payload);
  return { res, cookie: extractCookieHeader(res) };
}

export async function signInAndGetCookie(app: Express, email: string, password: string) {
  const res = await request(app).post('/api/v1/auth/sign-in/email').send({ email, password });
  return { res, cookie: extractCookieHeader(res) };
}
