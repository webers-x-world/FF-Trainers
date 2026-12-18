'use strict';
// Role-based permission model. Pure functions -> unit tested.
// Roles are stored server-side in admins/{uid}. The owner role is NEVER grantable;
// it is derived only from the OWNER_EMAIL server parameter.

const ALL_PERMISSIONS = [
  'tournaments.write',
  'tournaments.delete',
  'matches.write',
  'rooms.manage',
  'registrations.review',
  'results.publish',
  'leaderboards.manage',
  'announcements.send',
  'payments.view',
  'payments.settings',
  'audit.view',
  'admins.manage',
];

const ROLE_PERMISSIONS = {
  owner: ALL_PERMISSIONS,
  admin: ALL_PERMISSIONS.filter((p) => !['payments.settings', 'admins.manage'].includes(p)),
  moderator: ['matches.write', 'rooms.manage', 'registrations.review', 'results.publish', 'announcements.send'],
  support: ['registrations.review', 'payments.view'],
};

// Roles an owner may grant to others. 'owner' is intentionally absent.
const GRANTABLE_ROLES = ['admin', 'moderator', 'support'];

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function isOwnerIdentity(token, ownerEmail) {
  // token = decoded Firebase ID token. Require verified Google identity.
  if (!token || !ownerEmail) return false;
  return (
    token.email_verified === true &&
    token.firebase?.sign_in_provider === 'google.com' &&
    normalizeEmail(token.email) === normalizeEmail(ownerEmail)
  );
}

function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] ? [...ROLE_PERMISSIONS[role]] : [];
}

function hasPermission(adminDoc, permission) {
  if (!adminDoc || adminDoc.active !== true) return false;
  return permissionsFor(adminDoc.role).includes(permission);
}

/** Can `actor` (an admins doc) assign `role` to someone? Only owner, never 'owner'. */
function canGrantRole(actor, role) {
  return !!actor && actor.active === true && actor.role === 'owner' && GRANTABLE_ROLES.includes(role);
}

module.exports = {
  ALL_PERMISSIONS, ROLE_PERMISSIONS, GRANTABLE_ROLES,
  normalizeEmail, isOwnerIdentity, permissionsFor, hasPermission, canGrantRole,
};
