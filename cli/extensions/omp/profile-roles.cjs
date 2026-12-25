"use strict";
// chosen: picked in this OMP session, wins over everything. preferred: saved choice, only for roles without an account.
function withAccounts(profile, chosen = {}, preferred = {}) {
  if (profile.version !== 2) return profile;
  const role = spec => {
    const account = chosen[spec?.provider] || spec?.account || preferred[spec?.provider];
    return spec && typeof account === "string" ? Object.freeze({ ...spec, account }) : spec;
  };
  return Object.freeze({ ...profile, planner: role(profile.planner), executor: role(profile.executor), ...(profile.reviewer ? { reviewer: role(profile.reviewer) } : {}) });
}
module.exports = { withAccounts };
