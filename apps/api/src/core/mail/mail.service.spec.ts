import { Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { loadEnv, type AppEnv } from '../config/env';
import { describeMailError, MailService } from './mail.service';

jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: jest.fn() } }));
jest.mock('../config/env', () => ({ loadEnv: jest.fn() }));

describe('MailService required delivery', () => {
  const message = { to: 'personal@example.com', subject: 'Ticket', text: 'Task details' };
  const config: AppEnv = {
    NODE_ENV: 'test', PORT: 4000, APP_URL: 'http://localhost:5173', CORS_ORIGINS: 'http://localhost:5173',
    DATABASE_URL: 'postgresql://localhost/test', JWT_ACCESS_SECRET: 'x'.repeat(32), ENCRYPTION_KEY: 'x'.repeat(32),
    ACCESS_TOKEN_TTL_SECONDS: 900, REFRESH_TOKEN_TTL_DAYS: 30, SMTP_URL: 'smtp://localhost',
    MAIL_FROM: 'Elqyra <mail@example.com>', OUTBOX_POLL_MS: 2000, FILE_STORAGE_LIMIT_MB: 500, DATABASE_STORAGE_LIMIT_MB: 1024, LOG_EMAILS: false,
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
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: message.to, subject: message.subject, from: 'Elqyra <mail@example.com>', text: expect.stringContaining(message.text) }));
    sendMail.mockRejectedValueOnce(new Error('SMTP down'));
    await expect(mail.sendRequired(message)).rejects.toThrow('SMTP down');
  });

  it('renders task status and clickable task and website links in both formats', async () => {
    sendMail.mockResolvedValueOnce({ envelope: { from: 'mail@example.com', to: ['personal@example.com'] }, messageId: 'message', accepted: ['personal@example.com'], rejected: [], pending: [], response: '250 OK' });
    await new MailService().sendRequired({
      ...message,
      action: { label: 'View ticket', url: 'https://app.example.com/tasks?task=123' },
      taskStatus: { status: 'IN_PROGRESS', label: 'In progress' },
    });
    const sent = sendMail.mock.calls[0][0] as { html: string; text: string };
    expect(sent.html).toContain('Status: In progress');
    expect(sent.html).toContain('background:#fff2cc');
    expect(sent.html).toContain('href="https://app.example.com/tasks?task=123"');
    expect(sent.html).toContain('href="https://elqyra.com"');
    expect(sent.text).toContain('View ticket: https://app.example.com/tasks?task=123');
    expect(sent.text).toContain('https://elqyra.com');
  });

  it('uses a distinct colour for to-do tasks and escapes their status label', async () => {
    sendMail.mockResolvedValueOnce({ envelope: { from: 'mail@example.com', to: ['personal@example.com'] }, messageId: 'message', accepted: ['personal@example.com'], rejected: [], pending: [], response: '250 OK' });
    await new MailService().sendRequired({ ...message, taskStatus: { status: 'TODO', label: '<To do>' } });
    const sent = sendMail.mock.calls[0][0] as { html: string };
    expect(sent.html).toContain('background:#e7efff');
    expect(sent.html).toContain('Status: &lt;To do&gt;');
  });

  it('does not claim delivery when SMTP is not configured', async () => {
    jest.mocked(loadEnv).mockReturnValue({ ...config, SMTP_URL: '' });
    await expect(new MailService().sendRequired(message)).rejects.toThrow('SMTP is not configured');
  });

  it('logs the SMTP host and sender at startup, never the credentials', () => {
    jest.mocked(loadEnv).mockReturnValue({ ...config, SMTP_URL: 'smtp://login:secret-key@smtp-relay.brevo.com:2525' });
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      new MailService().onModuleInit();
      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0][0]).toContain('smtp-relay.brevo.com:2525 as Elqyra <mail@example.com>');
      expect(log.mock.calls[0][0]).not.toMatch(/login|secret-key/);
    } finally {
      log.mockRestore();
    }
  });

  it('logs nothing at startup when SMTP is not configured', () => {
    jest.mocked(loadEnv).mockReturnValue({ ...config, SMTP_URL: '' });
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      new MailService().onModuleInit();
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it.each([
    ['smtp://login:key@host:2525', 'smtp://login:key@host:2525?connectionTimeout=15000&greetingTimeout=15000&socketTimeout=30000'],
    ['smtp://host?pool=true', 'smtp://host?pool=true&connectionTimeout=15000&greetingTimeout=15000&socketTimeout=30000'],
    ['smtp://host?connectionTimeout=500', 'smtp://host?connectionTimeout=500&greetingTimeout=15000&socketTimeout=30000'],
  ])('adds default SMTP timeouts without changing %s', (smtpUrl, expected) => {
    jest.mocked(loadEnv).mockReturnValue({ ...config, SMTP_URL: smtpUrl });
    new MailService();
    expect(nodemailer.createTransport).toHaveBeenCalledWith(expected);
  });
});

describe('describeMailError', () => {
  it.each([
    [{ code: 'EAUTH', response: '535 5.7.8  Authentication\nfailed' }, 'The mail server rejected the SMTP login: 535 5.7.8 Authentication failed'],
    [{ code: 'EENVELOPE', response: '550 Sender is not verified' }, 'The mail server refused the message: 550 Sender is not verified'],
    [{ code: 'ETIMEDOUT' }, "The mail server didn't respond in time. Check its host and port; some hosts block outgoing SMTP ports."],
    [{ code: 'ESOCKET' }, "Couldn't connect to the mail server. Check its host and port, and whether it expects smtp:// or smtps://."],
    [new Error('anything else'), "The mail server couldn't deliver the message."],
  ])('explains %j', (err, expected) => {
    expect(describeMailError(err)).toBe(expected);
  });

  it('never echoes the raw error message, which can carry connection details', () => {
    const err = Object.assign(new Error('connect ECONNREFUSED login:key@10.0.0.1:2525'), { code: 'ESOCKET' });
    expect(describeMailError(err)).not.toMatch(/login|key|10\.0\.0\.1/);
  });

  it('caps how much of the server reply it repeats', () => {
    expect(describeMailError({ code: 'EAUTH', response: 'x'.repeat(500) }).length).toBeLessThan(260);
  });
});
