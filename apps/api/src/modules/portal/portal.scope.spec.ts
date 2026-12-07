import { toPortalProjectStatus, toPortalTaskStatus } from '@splec/shared';
import { authorKind, authorName, excerpt, isPortalOnlyRole, portalTaskLink, safeBrandColor } from './portal.scope';

describe('portal scope helpers', () => {
  it('only treats portal-access-only roles as safe for client users', () => {
    expect(isPortalOnlyRole(['portal.access'])).toBe(true);
    expect(isPortalOnlyRole(['portal.access', 'dashboard.view'])).toBe(false);
    expect(isPortalOnlyRole([])).toBe(false);
  });

  it('accepts only hex brand colours', () => {
    expect(safeBrandColor('#5B3FD9')).toBe('#5b3fd9');
    expect(safeBrandColor('#abc')).toBe('#abc');
    expect(safeBrandColor('red')).toBeNull();
    expect(safeBrandColor('#5b3fd9; background:url(x)')).toBeNull();
    expect(safeBrandColor(null)).toBeNull();
  });

  it('labels authors without exposing team surnames', () => {
    const team = { role: { key: 'project_manager' }, portalAccess: null, user: { firstName: 'Priya', lastName: 'Menon' } };
    const client = { role: { key: 'client' }, portalAccess: { clientId: 'c1' }, user: { firstName: 'Asha', lastName: 'Rao' } };
    expect([authorKind(team), authorName(team)]).toEqual(['TEAM', 'Priya']);
    expect([authorKind(client), authorName(client)]).toEqual(['CLIENT', 'Asha Rao']);
    // A revoked client user (access row removed) is still shown as the client.
    expect(authorKind({ ...client, portalAccess: null })).toBe('CLIENT');
  });

  it('maps internal statuses to client-facing ones', () => {
    expect(['AT_RISK', 'DELAYED', 'IN_PROGRESS'].map((s) => toPortalProjectStatus(s as 'AT_RISK'))).toEqual(['IN_PROGRESS', 'IN_PROGRESS', 'IN_PROGRESS']);
    expect(toPortalProjectStatus('NOT_STARTED')).toBe('PLANNING');
    expect(['BACKLOG', 'BLOCKED', 'CODE_REVIEW', 'TESTING', 'DONE'].map((s) => toPortalTaskStatus(s as 'DONE'))).toEqual(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'IN_REVIEW', 'DONE']);
  });

  it('builds portal deep links and short excerpts', () => {
    expect(portalTaskLink({ id: 't1', projectId: 'p1', type: 'SUPPORT' })).toBe('/portal/support?task=t1');
    expect(portalTaskLink({ id: 't1', projectId: 'p1', type: 'TASK' })).toBe('/portal/projects/p1?task=t1');
    expect(excerpt('a\n\n  b', 10)).toBe('a b');
    expect(excerpt('x'.repeat(20), 10)).toBe(`${'x'.repeat(9)}…`);
  });
});
