/** Signed-in Elearn sessions last 30 days when remembered. */
export const SESSION_DAYS = 30;

export const sessionExpiresAt = (from: Date = new Date()) => {
  const expiresAt = new Date(from);
  expiresAt.setDate(expiresAt.getDate() + SESSION_DAYS);
  return expiresAt;
};
