export interface ElearnPermissionDef {
  key: string;
  label: string;
  group: string;
  description: string;
  /** Admin-only permissions are locked and can never be assigned to a MEMBER. */
  adminOnly?: boolean;
}

export const ELEARN_PERMISSIONS: ElearnPermissionDef[] = [
  {
    key: 'dashboard.view',
    label: 'Overview dashboard',
    group: 'Overview',
    description: 'See Elearn summary statistics, recent attempts and recent questions.',
  },
  {
    key: 'content.subjects',
    label: 'Subjects',
    group: 'Content',
    description: 'Create, edit and remove subjects and their class links.',
  },
  {
    key: 'content.lessons',
    label: 'Lessons',
    group: 'Content',
    description: 'Write, publish and manage study-note lessons.',
  },
  {
    key: 'content.videos',
    label: 'Video Lessons',
    group: 'Content',
    description: 'Add and manage video lessons and their chapters.',
  },
  {
    key: 'content.news',
    label: 'News & Tips',
    group: 'Content',
    description: 'Publish study guides and Elearn news articles.',
  },
  {
    key: 'assessments.questions',
    label: 'Question Bank & Past Questions',
    group: 'Assessments',
    description: 'Add and edit practice and past-exam questions with answers and explanations.',
  },
  {
    key: 'assessments.practice',
    label: 'Practice Sets',
    group: 'Assessments',
    description: 'Build timed CBT practice sets from the question bank.',
  },
  {
    key: 'assessments.attempts',
    label: 'Attempts & Results',
    group: 'Assessments',
    description: 'View student CBT attempts, scores and corrections.',
  },
  {
    key: 'community.qa',
    label: 'Ask & Answer',
    group: 'Community',
    description: 'Answer, accept, hide and remove pupil questions and answers.',
  },
  {
    key: 'community.leaderboard',
    label: 'Leaderboard',
    group: 'Community',
    description: 'View the XP leaderboard and top learners.',
  },
  {
    key: 'accounts.admins',
    label: 'Elearn Admins',
    group: 'Accounts',
    description: 'Create, edit, suspend and remove Elearn administrator accounts.',
    adminOnly: true,
  },
  {
    key: 'accounts.members',
    label: 'Members & Access',
    group: 'Accounts',
    description: 'Create members and assign exactly which sections each member can access.',
    adminOnly: true,
  },
  {
    key: 'accounts.students',
    label: 'Students',
    group: 'Accounts',
    description: 'View, approve, suspend and reset passwords for student accounts.',
    adminOnly: true,
  },
  {
    key: 'classes.manage',
    label: 'Classes',
    group: 'Accounts',
    description: 'Manage the JSS and SSS class levels.',
    adminOnly: true,
  },
  {
    key: 'settings.manage',
    label: 'Settings',
    group: 'System',
    description: 'Security settings, XP rules and upcoming exam milestones.',
    adminOnly: true,
  },
];

export const ALL_PERMISSION_KEYS = ELEARN_PERMISSIONS.map((permission) => permission.key);

export const ADMIN_ONLY_PERMISSION_KEYS = ELEARN_PERMISSIONS.filter((p) => p.adminOnly).map(
  (p) => p.key,
);

export const MEMBER_ASSIGNABLE_PERMISSIONS = ELEARN_PERMISSIONS.filter((p) => !p.adminOnly).map(
  (p) => p.key,
);

const VALID_KEYS = new Set(ALL_PERMISSION_KEYS);
const ASSIGNABLE_KEYS = new Set(MEMBER_ASSIGNABLE_PERMISSIONS);

/**
 * Strict whitelist for member permissions. Unknown keys and admin-only keys
 * are dropped; duplicates are removed. Admin-only keys can never be granted
 * to a MEMBER, even if a compromised client sends them.
 */
export const sanitizeMemberPermissions = (input: unknown): string[] => {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const raw of input) {
    const key = String(raw ?? '').trim();
    if (!key || !VALID_KEYS.has(key) || !ASSIGNABLE_KEYS.has(key) || out.includes(key)) continue;
    out.push(key);
  }
  return out;
};

export const permissionsForRole = (role: string): string[] => {
  if (role === 'ADMIN') return [...ALL_PERMISSION_KEYS];
  return [];
};
