import nodemailer from 'nodemailer';
import { loadEnv, type AppEnv } from '../config/env';
import { MailService } from './mail.service';

jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: jest.fn() } }));
jest.mock('../config/env', () => ({ loadEnv: jest.fn() }));

describe('MailService required delivery', () => {
  const message = { to: 'personal@example.com', subject: 'Ticket', text: 'Task details' };
  const config: AppEnv = {
    NODE_ENV: 'test', PORT: 4000, APP_URL: 'http://localhost:5173', CORS_ORIGINS: 'http://localhost:5173',
    DATABASE_URL: 'postgresql://localhost/test', JWT_ACCESS_SECRET: 'x'.repeat(32), ENCRYPTION_KEY: 'x'.repeat(32),
    ACCESS_TOKEN_TTL_SECONDS: 900, REFRESH_TOKEN_TTL_DAYS: 30, SMTP_URL: 'smtp://localhost',
    MAIL_FROM: 'Elqyra <mail@example.com>', OUTBOX_POLL_MS: 2000, LOG_EMAILS: false,
    DEMO_LOGIN_ENABLED: false, DEMO_LOGIN_EMAIL: 'demo@example.com', REGISTRATION_ENABLED: true, SWAGGER_ENABLED: false,
  };
  const actual = jest.requireActual<typeof import('nodemailer')>('nodemailer');
  const transport = actual.createTransport('smtp://localhost');
  const sendMail = jest.spyOn(transport, 'sendMail');

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(loadEnv).mockReturnValue(config);
    jest.mocked(nodemailer.createTransport).mockReturnValue(transport);
  });

  it('sends through SMTP and propagates delivery failures', async () => {
    const mail = new MailService();
    sendMail.mockResolvedValueOnce({ envelope: { from: 'mail@example.com', to: ['personal@example.com'] }, messageId: 'message', accepted: ['personal@example.com'], rejected: [], pending: [], response: '250 OK' });
    await mail.sendRequired(message);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ ...message, from: 'Elqyra <mail@example.com>' }));
    sendMail.mockRejectedValueOnce(new Error('SMTP down'));
    await expect(mail.sendRequired(message)).rejects.toThrow('SMTP down');
  });

  it('does not claim delivery when SMTP is not configured', async () => {
    jest.mocked(loadEnv).mockReturnValue({ ...config, SMTP_URL: '' });
    await expect(new MailService().sendRequired(message)).rejects.toThrow('SMTP is not configured');
  });
});
