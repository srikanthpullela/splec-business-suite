import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { calculateInvoice, fiscalYearLabel } from '@splec/shared';
import { Db } from '../src/core/db/db.service';
import { MailService, type MailMessage } from '../src/core/mail/mail.service';
import { createTestApp, registerCompany, type TestCompany } from './helpers';

const iso = (offsetDays: number) => {
  // Company default time zone is Asia/Kolkata.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
};

/** supertest parser that keeps binary bodies (PDFs) intact. */
const binary = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(Buffer.from(c)));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

const tokenOf = (shareUrl: string) => shareUrl.split('/q/')[1]!;
const pickLine = (l: Record<string, unknown>) => ({
  description: l.description,
  hsnSac: l.hsnSac,
  quantity: Number(l.quantity),
  unitPrice: l.unitPrice,
  discountPercent: Number(l.discountPercent),
  taxRate: Number(l.taxRate),
  taxableAmount: l.taxableAmount,
  cgstAmount: l.cgstAmount,
  sgstAmount: l.sgstAmount,
  igstAmount: l.igstAmount,
  total: l.total,
});

const lines = [
  {
    description: 'Discovery & UX design',
    hsnSac: '998314',
    quantity: 2,
    unitPrice: 50000,
    discountPercent: 10,
    taxRate: 18,
  },
  { description: 'Hosting (annual)', quantity: 1, unitPrice: '12000.50', taxRate: 12 },
];

describe('Quotes & documents (e2e)', () => {
  let app: NestExpressApplication;
  let db: Db;
  let mail: MailService;
  let sendSpy: jest.SpyInstance<Promise<void>, [MailMessage]>;
  let a: TestCompany;
  let b: TestCompany;
  let employee: TestCompany;
  let sales: TestCompany;
  let pm: TestCompany;
  let fy: string;
  const ids: Record<string, string> = {};
  const server = () => request(app.getHttpServer());
  const inA = <T>(fn: (tx: Parameters<Parameters<Db['tenant']>[0]>[0]) => Promise<T>) =>
    db.tenant(fn, { tenantId: a.tenantId });

  /** Adds a new user to company A with the given system role and returns a helper scoped to A. */
  async function memberOfA(roleKey: string): Promise<TestCompany> {
    const other = await registerCompany(app);
    const me = await other.as('get', '/api/v1/auth/me').expect(200);
    const membershipId = await inA(async (tx) => {
      const role = await tx.role.findFirstOrThrow({ where: { tenantId: a.tenantId, key: roleKey } });
      return (
        await tx.membership.create({
          data: { tenantId: a.tenantId, userId: me.body.user.id, roleId: role.id },
        })
      ).id;
    });
    const sw = await other
      .as('post', '/api/v1/auth/switch-tenant')
      .send({ tenantId: a.tenantId })
      .expect(200);
    const token = sw.body.accessToken as string;
    return {
      ...other,
      token,
      tenantId: a.tenantId,
      membershipId,
      as: (m, url) => server()[m](url).set('Authorization', `Bearer ${token}`),
    };
  }

  async function sentQuotation(title: string, clientId = ids.clientTs) {
    const created = await a
      .as('post', '/api/v1/quotations')
      .send({ title, clientId, items: lines })
      .expect(201);
    const sent = await a.as('post', `/api/v1/quotations/${created.body.id}/send`).send({}).expect(200);
    return { id: created.body.id as string, token: tokenOf(sent.body.shareUrl), body: sent.body };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get(Db);
    mail = app.get(MailService);
    sendSpy = jest.spyOn(mail, 'send').mockImplementation(async () => undefined);
    a = await registerCompany(app);
    b = await registerCompany(app);
    fy = fiscalYearLabel(iso(0), 4);
    await inA(async (tx) => {
      await tx.companyProfile.update({
        where: { tenantId: a.tenantId },
        data: {
          legalName: 'Splec Developers Pvt Ltd',
          gstin: '36ABCDE1234F1Z5',
          stateCode: '36',
          state: 'Telangana',
          city: 'Hyderabad',
          email: 'sales@splec.test',
          brandColor: '#0f766e',
        },
      });
      ids.clientTs = (
        await tx.client.create({
          data: {
            tenantId: a.tenantId,
            name: 'Hyd Client',
            stateCode: '36',
            gstin: '36AAAAA1111A1Z5',
            email: 'accounts@hyd.test',
            paymentTermsDays: 30,
          },
        })
      ).id;
      await tx.clientContact.create({
        data: {
          tenantId: a.tenantId,
          clientId: ids.clientTs,
          name: 'Asha Rao',
          email: 'asha@hyd.test',
          isPrimary: true,
        },
      });
      ids.clientKa = (
        await tx.client.create({ data: { tenantId: a.tenantId, name: 'Blr Client', stateCode: '29' } })
      ).id;
      const stage =
        (await tx.pipelineStage.findFirst({
          where: { tenantId: a.tenantId },
          orderBy: { position: 'asc' },
        })) ??
        (await tx.pipelineStage.create({ data: { tenantId: a.tenantId, name: 'New Lead', position: 0 } }));
      ids.lead = (
        await tx.lead.create({
          data: { tenantId: a.tenantId, title: 'Website revamp', contactName: 'Asha Rao', stageId: stage.id },
        })
      ).id;
    });
    await db.tenant(
      async (tx) => {
        ids.clientB = (
          await tx.client.create({
            data: { tenantId: b.tenantId, name: 'B Client', stateCode: '29', email: 'b@b.test' },
          })
        ).id;
      },
      { tenantId: b.tenantId },
    );
    employee = await memberOfA('employee');
    sales = await memberOfA('sales_manager');
    pm = await memberOfA('project_manager');
  });

  afterAll(async () => {
    sendSpy.mockRestore();
    await app.close();
  });

  it('creates drafts whose totals match the shared GST calculator, numbered sequentially per fiscal year', async () => {
    const next = await a.as('get', '/api/v1/quotations/next-number').expect(200);
    expect(next.body).toMatchObject({
      number: `QT/${fy}/0001`,
      fiscalYear: fy,
      sellerStateCode: '36',
      defaultValidityDays: 30,
    });

    const intra = await a
      .as('post', '/api/v1/quotations')
      .send({
        title: 'Website revamp',
        clientId: ids.clientTs,
        leadId: ids.lead,
        issueDate: iso(0),
        items: lines,
        paymentTerms: '50% advance, 50% on delivery',
        deliveryTimeline: '6 weeks',
      })
      .expect(201);
    const ci = calculateInvoice(lines, 'INTRA_STATE');
    expect(intra.body).toMatchObject({
      number: `QT/${fy}/0001`,
      status: 'DRAFT',
      version: 1,
      taxMode: 'INTRA_STATE',
      issueDate: iso(0),
      validUntil: iso(30),
      subtotal: ci.subtotal,
      discountTotal: ci.discountTotal,
      taxableAmount: ci.taxableAmount,
      cgstTotal: ci.cgstTotal,
      sgstTotal: ci.sgstTotal,
      igstTotal: '0.00',
      taxTotal: ci.taxTotal,
      total: ci.total,
      lead: { id: ids.lead, title: 'Website revamp' },
      defaultRecipient: 'asha@hyd.test',
      shareLink: null,
      createdBy: { membershipId: a.membershipId },
    });
    expect(intra.body.items.map((i: { total: string }) => i.total)).toEqual(ci.lines.map((l) => l.total));
    expect(intra.body.versions).toHaveLength(1);
    ids.q1 = intra.body.id;

    const inter = await a
      .as('post', '/api/v1/quotations')
      .send({ title: 'Consulting retainer', clientId: ids.clientKa, items: lines })
      .expect(201);
    const ce = calculateInvoice(lines, 'INTER_STATE');
    expect(inter.body).toMatchObject({
      number: `QT/${fy}/0002`,
      taxMode: 'INTER_STATE',
      igstTotal: ce.igstTotal,
      cgstTotal: '0.00',
      sgstTotal: '0.00',
      total: ce.total,
    });
    ids.q2 = inter.body.id;

    await a.as('post', '/api/v1/quotations').send({ title: 'x', clientId: ids.clientTs }).expect(400);
    await a
      .as('post', '/api/v1/quotations')
      .send({ title: 'Unknown lead', clientId: ids.clientTs, leadId: randomUUID() })
      .expect(400);
    await a
      .as('post', '/api/v1/quotations')
      .send({ title: 'Other tenant client', clientId: ids.clientB })
      .expect(400);
    await a
      .as('post', '/api/v1/quotations')
      .send({ title: 'Bad dates', clientId: ids.clientTs, issueDate: iso(5), validUntil: iso(1) })
      .expect(400);
    await a
      .as('post', '/api/v1/quotations')
      .send({
        title: 'Bad rate',
        clientId: ids.clientTs,
        items: [{ description: 'x', quantity: 1, unitPrice: 1, taxRate: 7 }],
      })
      .expect(400);
    // Failed creates roll back the sequence.
    expect((await a.as('get', '/api/v1/quotations/next-number').expect(200)).body.number).toBe(
      `QT/${fy}/0003`,
    );
  });

  it('edits drafts (re-deriving GST when the client changes) and soft-deletes them', async () => {
    const draft = await a
      .as('post', '/api/v1/quotations')
      .send({ title: 'Small job', clientId: ids.clientKa, items: [lines[1]] })
      .expect(201);
    expect(draft.body.taxMode).toBe('INTER_STATE');
    const upd = await a
      .as('patch', `/api/v1/quotations/${draft.body.id}`)
      .send({ clientId: ids.clientTs, title: 'Small job (revised scope)' })
      .expect(200);
    expect(upd.body).toMatchObject({
      title: 'Small job (revised scope)',
      clientId: ids.clientTs,
      taxMode: 'INTRA_STATE',
      total: calculateInvoice([lines[1]], 'INTRA_STATE').total,
    });
    await a.as('delete', `/api/v1/quotations/${draft.body.id}`).expect(204);
    await a.as('get', `/api/v1/quotations/${draft.body.id}`).expect(404);
    const row = await inA((tx) => tx.quotation.findUnique({ where: { id: draft.body.id } }));
    expect(row?.deletedAt).toBeTruthy();
    const list = await a.as('get', '/api/v1/quotations').expect(200);
    expect(list.body.items.map((q: { id: string }) => q.id)).not.toContain(draft.body.id);
  });

  it('sends: freezes parties, creates a share link (hash only) and emails the PDF to the primary contact', async () => {
    sendSpy.mockClear();
    const res = await a
      .as('post', `/api/v1/quotations/${ids.q1}/send`)
      .send({ message: 'Looking forward to working together.' })
      .expect(200);
    expect(res.body).toMatchObject({
      emailSent: false,
      emailStatus: 'NOT_CONFIGURED',
      recipient: 'asha@hyd.test',
    });
    expect(res.body.shareUrl).toMatch(/^http:\/\/localhost:5173\/q\/[A-Za-z0-9_-]{43}$/);
    expect(res.body.quotation).toMatchObject({
      status: 'SENT',
      shareLink: { active: true, url: res.body.shareUrl, viewCount: 0 },
    });
    expect(res.body.quotation.sentAt).toBeTruthy();
    expect(res.body.quotation.seller).toMatchObject({
      name: 'Splec Developers Pvt Ltd',
      gstin: '36ABCDE1234F1Z5',
    });
    expect(res.body.quotation.buyer).toMatchObject({ name: 'Hyd Client', gstin: '36AAAAA1111A1Z5' });
    ids.token1 = tokenOf(res.body.shareUrl);

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const msg = sendSpy.mock.calls[0]![0];
    expect(msg).toMatchObject({
      to: 'asha@hyd.test',
      replyTo: 'sales@splec.test',
      action: { url: res.body.shareUrl },
    });
    expect(msg.text).toContain('Hi Asha Rao');
    expect(msg.text).toContain('Looking forward to working together.');
    expect(msg.attachments).toHaveLength(1);
    expect(msg.attachments![0]).toMatchObject({
      filename: `QT-${fy}-0001.pdf`,
      contentType: 'application/pdf',
    });
    expect(msg.attachments![0]!.content.subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const link = await inA((tx) =>
      tx.shareLink.findFirstOrThrow({ where: { tenantId: a.tenantId, entityId: ids.q1 } }),
    );
    expect(link).toMatchObject({ entityType: 'quotation', revokedAt: null });
    expect(link.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(link.tokenHash).not.toContain(ids.token1);
    expect(link.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    await a.as('patch', `/api/v1/quotations/${ids.q1}`).send({ title: 'Changed' }).expect(409);
    await a.as('delete', `/api/v1/quotations/${ids.q1}`).expect(409);

    // Re-sending reuses the active link; with SMTP configured the email is reported as sent.
    sendSpy.mockClear();
    const enabled = jest.spyOn(mail, 'enabled', 'get').mockReturnValue(true);
    const again = await a
      .as('post', `/api/v1/quotations/${ids.q1}/send`)
      .send({ to: 'CFO@hyd.test' })
      .expect(200);
    enabled.mockRestore();
    expect(again.body).toMatchObject({
      shareUrl: res.body.shareUrl,
      emailSent: true,
      emailStatus: 'SENT',
      recipient: 'cfo@hyd.test',
    });
    expect(sendSpy.mock.calls[0]![0].text).toContain('Hi Hyd Client');

    const audits = await inA((tx) =>
      tx.auditLog.findMany({
        where: { tenantId: a.tenantId, entityId: ids.q1, action: 'quotation.sent' },
        orderBy: { createdAt: 'asc' },
      }),
    );
    expect(audits).toHaveLength(2);
    expect(audits[1]!.summary).toContain('emailed to cfo@hyd.test');
    expect(
      await inA((tx) => tx.outboxEvent.count({ where: { tenantId: a.tenantId, type: 'quotation.sent' } })),
    ).toBe(2);
  });

  it('serves the public link without auth, counts views and hides the URL from view-only users', async () => {
    const view = await server().get(`/api/v1/public/quotes/${ids.token1}`).expect(200);
    expect(view.body).toMatchObject({
      canRespond: true,
      superseded: false,
      company: { brandColor: '#0f766e', email: 'sales@splec.test' },
      quotation: {
        number: `QT/${fy}/0001`,
        title: 'Website revamp',
        status: 'SENT',
        paymentTerms: '50% advance, 50% on delivery',
        deliveryTimeline: '6 weeks',
      },
    });
    expect(view.body.quotation.items[0].id).toBeUndefined();
    expect(JSON.stringify(view.body)).not.toContain(ids.q1);
    await server().get(`/api/v1/public/quotes/${ids.token1}`).expect(200);

    const pdf = await server()
      .get(`/api/v1/public/quotes/${ids.token1}/pdf`)
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');

    const owner = await a.as('get', `/api/v1/quotations/${ids.q1}`).expect(200);
    expect(owner.body.shareLink).toMatchObject({
      viewCount: 2,
      active: true,
      url: `http://localhost:5173/q/${ids.token1}`,
    });
    expect(owner.body.shareLink.lastViewedAt).toBeTruthy();
    const viewer = await pm.as('get', `/api/v1/quotations/${ids.q1}`).expect(200);
    expect(viewer.body.shareLink).toMatchObject({ viewCount: 2, url: null });
  });

  it('lets the client accept by typing their name, auditing it and notifying the team', async () => {
    await server()
      .post(`/api/v1/public/quotes/${ids.token1}/respond`)
      .send({ decision: 'ACCEPT' })
      .expect(400);
    const res = await server()
      .post(`/api/v1/public/quotes/${ids.token1}/respond`)
      .send({ decision: 'ACCEPT', name: '  Asha Rao ' })
      .expect(200);
    expect(res.body).toMatchObject({
      canRespond: false,
      quotation: { status: 'ACCEPTED', respondedByName: 'Asha Rao' },
    });
    expect(res.body.quotation.respondedAt).toBeTruthy();
    const dup = await server()
      .post(`/api/v1/public/quotes/${ids.token1}/respond`)
      .send({ decision: 'REJECT', name: 'Asha Rao' })
      .expect(409);
    expect(dup.body.code).toBe('QUOTATION_ALREADY_DECIDED');

    const notes = await inA((tx) =>
      tx.notification.findMany({ where: { tenantId: a.tenantId, type: 'quotation.accepted' } }),
    );
    expect(notes.map((n) => n.recipientId).sort()).toEqual([a.membershipId, sales.membershipId].sort());
    expect(notes[0]).toMatchObject({ link: `/finance/quotations/${ids.q1}` });
    expect(notes[0]!.title).toBe(`Asha Rao accepted quotation QT/${fy}/0001`);
    const audit = await inA((tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { tenantId: a.tenantId, entityId: ids.q1, action: 'quotation.accepted' },
      }),
    );
    expect(audit).toMatchObject({ actorUserId: null, actorName: 'Asha Rao (client)' });
    expect(
      await inA((tx) =>
        tx.outboxEvent.count({ where: { tenantId: a.tenantId, type: 'quotation.accepted' } }),
      ),
    ).toBe(1);
  });

  it('converts an accepted quotation into a draft invoice with identical lines and totals (idempotent)', async () => {
    await sales.as('post', `/api/v1/quotations/${ids.q1}/convert-to-invoice`).send({}).expect(403);
    const conv = await a.as('post', `/api/v1/quotations/${ids.q1}/convert-to-invoice`).send({}).expect(200);
    expect(conv.body).toMatchObject({
      created: true,
      invoice: { status: 'DRAFT' },
      quotation: { status: 'CONVERTED', convertedInvoice: { id: conv.body.invoice.id } },
    });
    const q = conv.body.quotation;
    const inv = await a.as('get', `/api/v1/invoices/${conv.body.invoice.id}`).expect(200);
    expect(inv.body).toMatchObject({
      status: 'DRAFT',
      clientId: ids.clientTs,
      taxMode: q.taxMode,
      subtotal: q.subtotal,
      discountTotal: q.discountTotal,
      taxableAmount: q.taxableAmount,
      cgstTotal: q.cgstTotal,
      sgstTotal: q.sgstTotal,
      igstTotal: q.igstTotal,
      taxTotal: q.taxTotal,
      total: q.total,
    });
    expect(inv.body.items.map(pickLine)).toEqual(q.items.map(pickLine));
    expect(inv.body.notes).toContain(q.number);
    ids.invoice = conv.body.invoice.id;

    const again = await a.as('post', `/api/v1/quotations/${ids.q1}/convert-to-invoice`).send({}).expect(200);
    expect(again.body).toMatchObject({ created: false, invoice: { id: ids.invoice } });
    expect(
      await inA((tx) => tx.invoice.count({ where: { tenantId: a.tenantId, clientId: ids.clientTs } })),
    ).toBe(1);
  });

  it('converts it into a project once, following delivery rules', async () => {
    await sales.as('post', `/api/v1/quotations/${ids.q1}/convert-to-project`).send({}).expect(403);
    const res = await a.as('post', `/api/v1/quotations/${ids.q1}/convert-to-project`).send({}).expect(200);
    expect(res.body).toMatchObject({
      created: true,
      project: { name: 'Website revamp' },
      quotation: { projectId: res.body.project.id },
    });
    expect(res.body.project.code).toMatch(/^[A-Z][A-Z0-9]{1,9}$/);
    const project = await a.as('get', `/api/v1/projects/${res.body.project.id}`).expect(200);
    expect(project.body).toMatchObject({
      name: 'Website revamp',
      status: 'PLANNING',
      billingType: 'FIXED_PRICE',
      contractValue: res.body.quotation.taxableAmount,
      client: { id: ids.clientTs },
      manager: { membershipId: a.membershipId },
    });
    expect(project.body.members).toEqual(
      expect.arrayContaining([expect.objectContaining({ membershipId: a.membershipId, role: 'MANAGER' })]),
    );
    const again = await a.as('post', `/api/v1/quotations/${ids.q1}/convert-to-project`).send({}).expect(200);
    expect(again.body).toMatchObject({ created: false, project: { id: res.body.project.id } });
    expect((await a.as('post', `/api/v1/quotations/${ids.q1}/revise`).expect(409)).body.code).toBe(
      'QUOTATION_CONVERTED',
    );
  });

  it('revises into a v2 chain; sending v2 supersedes v1', async () => {
    const sent = await a.as('post', `/api/v1/quotations/${ids.q2}/send`).send({}).expect(200);
    expect(sent.body).toMatchObject({ emailSent: false, emailStatus: 'NO_RECIPIENT', recipient: null });
    ids.token2 = tokenOf(sent.body.shareUrl);

    const v2 = await a.as('post', `/api/v1/quotations/${ids.q2}/revise`).expect(201);
    expect(v2.body).toMatchObject({
      number: `QT/${fy}/0002-v2`,
      version: 2,
      status: 'DRAFT',
      previousVersionId: ids.q2,
      title: 'Consulting retainer',
      total: sent.body.quotation.total,
      issueDate: iso(0),
      validUntil: iso(30),
    });
    expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([1, 2]);
    ids.q2v2 = v2.body.id;
    expect((await a.as('post', `/api/v1/quotations/${ids.q2}/revise`).expect(409)).body.code).toBe(
      'QUOTATION_HAS_NEWER_VERSION',
    );

    const src = await a.as('get', `/api/v1/quotations/${ids.q2}`).expect(200);
    expect(src.body).toMatchObject({
      status: 'SENT',
      isSuperseded: false,
      nextVersion: { id: ids.q2v2, version: 2, status: 'DRAFT' },
    });
    let sentList = await a.as('get', '/api/v1/quotations?status=SENT').expect(200);
    expect(sentList.body.items.map((q: { id: string }) => q.id)).toContain(ids.q2);

    const sentV2 = await a.as('post', `/api/v1/quotations/${ids.q2v2}/send`).send({}).expect(200);
    ids.token2v2 = tokenOf(sentV2.body.shareUrl);
    sentList = await a.as('get', '/api/v1/quotations?status=SENT').expect(200);
    const sentIds = sentList.body.items.map((q: { id: string }) => q.id);
    expect(sentIds).toContain(ids.q2v2);
    expect(sentIds).not.toContain(ids.q2);
    expect((await a.as('get', `/api/v1/quotations/${ids.q2}`).expect(200)).body.isSuperseded).toBe(true);

    const pub = await server().get(`/api/v1/public/quotes/${ids.token2}`).expect(200);
    expect(pub.body).toMatchObject({ superseded: true, canRespond: false });
    const late = await server()
      .post(`/api/v1/public/quotes/${ids.token2}/respond`)
      .send({ decision: 'ACCEPT', name: 'Ravi Kumar' })
      .expect(409);
    expect(late.body.code).toBe('QUOTATION_SUPERSEDED');
  });

  it('reads sent quotations past validity as EXPIRED and refuses to accept them', async () => {
    const q3 = await sentQuotation('Mobile app phase 1');
    ids.q3 = q3.id;
    await inA((tx) =>
      tx.quotation.update({
        where: { id: q3.id },
        data: { validUntil: new Date(`${iso(-1)}T00:00:00.000Z`) },
      }),
    );

    const pub = await server().get(`/api/v1/public/quotes/${q3.token}`).expect(200);
    expect(pub.body).toMatchObject({ canRespond: false, quotation: { status: 'EXPIRED' } });
    const accept = await server()
      .post(`/api/v1/public/quotes/${q3.token}/respond`)
      .send({ decision: 'ACCEPT', name: 'Asha Rao' })
      .expect(409);
    expect(accept.body.code).toBe('QUOTATION_EXPIRED');
    await a.as('post', `/api/v1/quotations/${q3.id}/mark`).send({ decision: 'ACCEPTED' }).expect(409);
    expect((await a.as('post', `/api/v1/quotations/${q3.id}/send`).send({}).expect(409)).body.code).toBe(
      'QUOTATION_EXPIRED',
    );
    expect((await inA((tx) => tx.quotation.findUniqueOrThrow({ where: { id: q3.id } }))).status).toBe(
      'EXPIRED',
    );

    await inA((tx) =>
      tx.shareLink.updateMany({
        where: { tenantId: a.tenantId, entityId: q3.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      }),
    );
    const gone = await server().get(`/api/v1/public/quotes/${q3.token}`).expect(404);
    expect(gone.body.code).toBe('LINK_EXPIRED');
  });

  it('records offline decisions by staff; only accepted (or force-converted) quotations convert', async () => {
    const q4 = await sentQuotation('Support retainer');
    ids.q4 = q4.id;
    const marked = await sales
      .as('post', `/api/v1/quotations/${q4.id}/mark`)
      .send({ decision: 'REJECTED', reason: 'Budget cut' })
      .expect(200);
    expect(marked.body).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Budget cut',
      respondedByName: 'Hyd Client',
    });
    const notes = await inA((tx) =>
      tx.notification.findMany({ where: { tenantId: a.tenantId, type: 'quotation.rejected' } }),
    );
    expect(notes.map((n) => n.recipientId)).toEqual([a.membershipId]);
    expect(
      (await a.as('post', `/api/v1/quotations/${q4.id}/convert-to-invoice`).send({ force: true }).expect(409))
        .body.code,
    ).toBe('QUOTATION_NOT_ACCEPTED');

    const q5 = await sentQuotation('Data migration');
    ids.q5 = q5.id;
    expect(
      (await a.as('post', `/api/v1/quotations/${q5.id}/convert-to-invoice`).send({}).expect(409)).body.code,
    ).toBe('QUOTATION_NOT_ACCEPTED');
    const forced = await a
      .as('post', `/api/v1/quotations/${q5.id}/convert-to-invoice`)
      .send({ force: true })
      .expect(200);
    expect(forced.body).toMatchObject({ created: true, quotation: { status: 'CONVERTED' } });
    expect(
      (await a.as('post', `/api/v1/quotations/${q5.id}/mark`).send({ decision: 'ACCEPTED' }).expect(409)).body
        .code,
    ).toBe('QUOTATION_ALREADY_DECIDED');
  });

  it('regenerated and revoked links stop working; unknown tokens are 404', async () => {
    const oldUrl = `http://localhost:5173/q/${ids.token1}`;
    const fresh = await a.as('post', `/api/v1/quotations/${ids.q1}/share-link`).expect(200);
    expect(fresh.body.shareUrl).not.toBe(oldUrl);
    expect(fresh.body.shareLink).toMatchObject({ active: true, url: fresh.body.shareUrl, viewCount: 0 });
    await server().get(`/api/v1/public/quotes/${ids.token1}`).expect(404);
    const token = tokenOf(fresh.body.shareUrl);
    await server().get(`/api/v1/public/quotes/${token}`).expect(200);

    await a.as('delete', `/api/v1/quotations/${ids.q1}/share-link`).expect(204);
    await server().get(`/api/v1/public/quotes/${token}`).expect(404);
    await server().get(`/api/v1/public/quotes/${token}/pdf`).expect(404);
    await server()
      .post(`/api/v1/public/quotes/${token}/respond`)
      .send({ decision: 'ACCEPT', name: 'Asha Rao' })
      .expect(404);
    await server().get('/api/v1/public/quotes/not-a-token').expect(404);
    await server()
      .get(`/api/v1/public/quotes/${'A'.repeat(43)}`)
      .expect(404);
    expect((await a.as('get', `/api/v1/quotations/${ids.q1}`).expect(200)).body.shareLink).toMatchObject({
      active: false,
      url: null,
    });

    const draft = await a
      .as('post', '/api/v1/quotations')
      .send({ title: 'Unsent draft', clientId: ids.clientKa, items: lines })
      .expect(201);
    ids.draft = draft.body.id;
    expect((await a.as('post', `/api/v1/quotations/${ids.draft}/share-link`).expect(409)).body.code).toBe(
      'QUOTATION_NOT_SENT',
    );
  });

  it('downloads quotation and invoice PDFs with document file names', async () => {
    const qpdf = await a
      .as('get', `/api/v1/quotations/${ids.q1}/pdf`)
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect(qpdf.headers['content-type']).toBe('application/pdf');
    expect(qpdf.headers['content-disposition']).toBe(`attachment; filename="QT-${fy}-0001.pdf"`);
    expect((qpdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    await a.as('get', `/api/v1/quotations/${ids.draft}/pdf`).expect(200);

    const issued = await a.as('post', `/api/v1/invoices/${ids.invoice}/issue`).expect(200);
    expect(issued.body.number).toBe(`INV/${fy}/0001`);
    const ipdf = await a
      .as('get', `/api/v1/invoices/${ids.invoice}/pdf`)
      .buffer(true)
      .parse(binary as never)
      .expect(200);
    expect(ipdf.headers['content-type']).toBe('application/pdf');
    expect(ipdf.headers['content-disposition']).toBe(`attachment; filename="INV-${fy}-0001.pdf"`);
    expect((ipdf.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('emails issued invoices with the PDF attached', async () => {
    const draftInvoice = await a
      .as('post', '/api/v1/invoices')
      .send({ clientId: ids.clientTs, items: [lines[0]] })
      .expect(201);
    expect(
      (await a.as('post', `/api/v1/invoices/${draftInvoice.body.id}/email`).send({}).expect(409)).body.code,
    ).toBe('INVOICE_NOT_ISSUED');

    sendSpy.mockClear();
    const enabled = jest.spyOn(mail, 'enabled', 'get').mockReturnValue(true);
    const res = await a
      .as('post', `/api/v1/invoices/${ids.invoice}/email`)
      .send({ message: 'Thank you for your business.' })
      .expect(200);
    enabled.mockRestore();
    expect(res.body).toEqual({ emailSent: true, emailStatus: 'SENT', recipient: 'asha@hyd.test' });
    const msg = sendSpy.mock.calls[0]![0];
    expect(msg).toMatchObject({
      to: 'asha@hyd.test',
      subject: expect.stringContaining(`INV/${fy}/0001`),
      replyTo: 'sales@splec.test',
    });
    expect(msg.text).toContain('Thank you for your business.');
    expect(msg.attachments![0]).toMatchObject({
      filename: `INV-${fy}-0001.pdf`,
      contentType: 'application/pdf',
    });
    expect(
      await inA((tx) =>
        tx.auditLog.count({
          where: { tenantId: a.tenantId, entityId: ids.invoice, action: 'invoice.emailed' },
        }),
      ),
    ).toBe(1);

    const off = await a
      .as('post', `/api/v1/invoices/${ids.invoice}/email`)
      .send({ to: 'ap@hyd.test' })
      .expect(200);
    expect(off.body).toEqual({ emailSent: false, emailStatus: 'NOT_CONFIGURED', recipient: 'ap@hyd.test' });

    const noEmail = await a
      .as('post', '/api/v1/invoices')
      .send({ clientId: ids.clientKa, items: [lines[1]] })
      .expect(201);
    await a.as('post', `/api/v1/invoices/${noEmail.body.id}/issue`).expect(200);
    expect(
      (await a.as('post', `/api/v1/invoices/${noEmail.body.id}/email`).send({}).expect(400)).body.code,
    ).toBe('NO_RECIPIENT');
  });

  it('reports stats for current versions and filters the list', async () => {
    const stats = await a.as('get', '/api/v1/quotations/stats').expect(200);
    // q1 + q5 converted, q2v2 sent (q2 superseded), q3 expired, q4 rejected, one draft (the deleted draft is gone).
    expect(stats.body.byStatus).toMatchObject({
      DRAFT: { count: 1 },
      SENT: { count: 1 },
      ACCEPTED: { count: 0 },
      REJECTED: { count: 1 },
      EXPIRED: { count: 1 },
      CONVERTED: { count: 2 },
    });
    expect(stats.body).toMatchObject({
      openCount: 1,
      openValue: stats.body.byStatus.SENT.total,
      acceptanceRate: 0.5,
      decidedCount: 4,
      expiringThisWeek: 0,
    });

    const converted = await a.as('get', '/api/v1/quotations?status=CONVERTED').expect(200);
    expect(converted.body.total).toBe(2);
    const byClient = await a.as('get', '/api/v1/quotations?q=blr').expect(200);
    expect(byClient.body.items.map((q: { id: string }) => q.id).sort()).toEqual([ids.q2v2, ids.draft].sort());
    const page = await a.as('get', '/api/v1/quotations?pageSize=2&sort=number').expect(200);
    expect(page.body).toMatchObject({ total: 6, pageSize: 2 });
    expect(page.body.items[0].number).toBe(`QT/${fy}/0001`);
  });

  it('isolates tenants: B cannot read, act on or reference A’s quotations, and links only act on their own quotation', async () => {
    await b.as('get', `/api/v1/quotations/${ids.q1}`).expect(404);
    await b.as('patch', `/api/v1/quotations/${ids.draft}`).send({ title: 'Hijack' }).expect(404);
    await b.as('post', `/api/v1/quotations/${ids.q2v2}/send`).send({}).expect(404);
    await b.as('post', `/api/v1/quotations/${ids.q2v2}/mark`).send({ decision: 'ACCEPTED' }).expect(404);
    await b.as('post', `/api/v1/quotations/${ids.q1}/convert-to-invoice`).send({ force: true }).expect(404);
    await b.as('post', `/api/v1/quotations/${ids.q1}/convert-to-project`).send({ force: true }).expect(404);
    await b.as('post', `/api/v1/quotations/${ids.q1}/share-link`).expect(404);
    await b.as('get', `/api/v1/quotations/${ids.q1}/pdf`).expect(404);
    await b.as('get', `/api/v1/invoices/${ids.invoice}/pdf`).expect(404);
    await b.as('post', `/api/v1/invoices/${ids.invoice}/email`).send({ to: 'x@y.test' }).expect(404);
    await b
      .as('post', '/api/v1/quotations')
      .send({ title: 'Steal client', clientId: ids.clientTs })
      .expect(400);
    expect((await b.as('get', '/api/v1/quotations').expect(200)).body.total).toBe(0);

    const qb = await b
      .as('post', '/api/v1/quotations')
      .send({ title: 'B proposal', clientId: ids.clientB, items: lines })
      .expect(201);
    expect(qb.body.number).toBe(`QT/${fy}/0001`);
    await b.as('post', `/api/v1/quotations/${qb.body.id}/send`).send({}).expect(200);
    await a.as('get', `/api/v1/quotations/${qb.body.id}`).expect(404);
    await a.as('post', `/api/v1/quotations/${qb.body.id}/mark`).send({ decision: 'ACCEPTED' }).expect(404);

    // A's link decides A's quotation only.
    const res = await server()
      .post(`/api/v1/public/quotes/${ids.token2v2}/respond`)
      .send({ decision: 'REJECT', name: 'Ravi Kumar', reason: 'Went with another vendor' })
      .expect(200);
    expect(res.body.quotation).toMatchObject({
      number: `QT/${fy}/0002-v2`,
      status: 'REJECTED',
      rejectionReason: 'Went with another vendor',
    });
    expect((await b.as('get', `/api/v1/quotations/${qb.body.id}`).expect(200)).body.status).toBe('SENT');
    expect(
      await db.tenant((tx) => tx.notification.count({ where: { tenantId: b.tenantId } }), {
        tenantId: b.tenantId,
      }),
    ).toBe(0);
  });

  it('enforces permissions', async () => {
    await employee.as('get', '/api/v1/quotations').expect(403);
    await employee.as('get', '/api/v1/quotations/stats').expect(403);
    await employee.as('get', `/api/v1/quotations/${ids.q1}`).expect(403);
    await employee
      .as('post', '/api/v1/quotations')
      .send({ title: 'Nope', clientId: ids.clientTs })
      .expect(403);
    await employee.as('get', `/api/v1/quotations/${ids.q1}/pdf`).expect(403);
    await employee.as('get', `/api/v1/invoices/${ids.invoice}/pdf`).expect(403);
    await employee.as('post', `/api/v1/invoices/${ids.invoice}/email`).send({}).expect(403);

    // Project managers can view quotations but not create, send or convert them.
    await pm.as('get', '/api/v1/quotations').expect(200);
    await pm.as('post', '/api/v1/quotations').send({ title: 'Nope', clientId: ids.clientTs }).expect(403);
    await pm.as('post', `/api/v1/quotations/${ids.draft}/send`).send({}).expect(403);
    await pm.as('post', `/api/v1/quotations/${ids.q1}/share-link`).expect(403);
    await pm.as('delete', `/api/v1/quotations/${ids.draft}`).expect(403);

    // Sales managers send quotations but have no invoices.issue for emailing invoices.
    await sales.as('post', `/api/v1/invoices/${ids.invoice}/email`).send({}).expect(403);
    await sales.as('get', `/api/v1/invoices/${ids.invoice}/pdf`).expect(200);
  });
});
