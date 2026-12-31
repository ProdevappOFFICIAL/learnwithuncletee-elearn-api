import { describe, expect, it } from 'vitest';
import {
  ADMIN_ONLY_PERMISSION_KEYS,
  ALL_PERMISSION_KEYS,
  MEMBER_ASSIGNABLE_PERMISSIONS,
  permissionsForRole,
  sanitizeMemberPermissions,
} from './permissions.catalog';

describe('Elearn permission catalog', () => {
  it('locks account, role, class and settings permissions to ADMIN', () => {
    for (const key of [
      'accounts.admins',
      'accounts.members',
      'accounts.students',
      'classes.manage',
      'settings.manage',
    ]) {
      expect(ADMIN_ONLY_PERMISSION_KEYS).toContain(key);
      expect(MEMBER_ASSIGNABLE_PERMISSIONS).not.toContain(key);
    }
  });

  it('never lets a member be granted admin-only or unknown permissions', () => {
    const result = sanitizeMemberPermissions([
      'content.lessons',
      'accounts.admins',
      'accounts.members',
      'settings.manage',
      'made.up.key',
      'content.lessons',
      'community.qa',
    ]);
    expect(result).toEqual(['content.lessons', 'community.qa']);
  });

  it('handles malformed input safely', () => {
    expect(sanitizeMemberPermissions(null)).toEqual([]);
    expect(sanitizeMemberPermissions('content.lessons')).toEqual([]);
    expect(sanitizeMemberPermissions([null, 42, {}, 'dashboard.view'])).toEqual(['dashboard.view']);
  });

  it('gives ADMIN every permission and STUDENT none', () => {
    expect(permissionsForRole('ADMIN')).toEqual(ALL_PERMISSION_KEYS);
    expect(permissionsForRole('STUDENT')).toEqual([]);
    expect(permissionsForRole('MEMBER')).toEqual([]);
  });
});
