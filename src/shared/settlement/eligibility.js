/**
 * Late-joiner and early-leaver expense eligibility guards.
 */

const DATE_ONLY_LEN = 10;

function parseTemporal(value) {
  const str = String(value || '').trim();
  const isDateOnly = str.length === DATE_ONLY_LEN;
  const day = str.slice(0, DATE_ONLY_LEN);
  const iso = isDateOnly
    ? `${day}T00:00:00Z`
    : (/[Zz]|[+-]\d{2}:\d{2}$/.test(str) ? str : `${str}Z`);
  const ms = new Date(iso).getTime();
  return { day, ms: Number.isNaN(ms) ? 0 : ms, isDateOnly };
}

/**
 * Determines whether a member was active at the expense timestamp.
 * @param {{ joinedAt: string, leftAt?: string|null }} member
 * @param {string} expenseDate
 * @returns {boolean}
 */
export function isMemberEligibleForExpense(member, expenseDate) {
  const exp = parseTemporal(expenseDate);
  const joined = parseTemporal(member.joinedAt);

  if (exp.isDateOnly || joined.isDateOnly) {
    if (joined.day > exp.day) return false;
  } else if (joined.ms > exp.ms) {
    return false;
  }

  if (member.leftAt) {
    const left = parseTemporal(member.leftAt);
    if (exp.isDateOnly || left.isDateOnly) {
      if (left.day < exp.day) return false;
    } else if (left.ms < exp.ms) {
      return false;
    }
  }

  return true;
}

/**
 * Validates member eligibility for an expense date, enforcing Trip Admin privilege on overrides.
 * @param {Array<object>} members
 * @param {string} expenseDate
 * @param {boolean} adminOverride
 * @param {boolean} callerIsAdmin
 * @param {Map<string, string>|null} [displayMap=null]
 * @returns {{ overrideSet?: Set<string>, error?: string }}
 */
export function checkEligibility(members, expenseDate, adminOverride, callerIsAdmin, displayMap = null) {
  const outOfWindow = members.filter((m) => !isMemberEligibleForExpense(m, expenseDate));
  if (outOfWindow.length > 0) {
    if (!adminOverride) {
      const names = outOfWindow.map((m) => displayMap?.get(m.id) || m.name).join(', ');
      return {
        error: `${names} joined after or left before ${expenseDate.slice(0, DATE_ONLY_LEN)}. Enable Admin override to include them.`
      };
    }
    if (!callerIsAdmin) {
      return { error: 'Only a Trip Admin can override late-joiner or early-leaver eligibility.' };
    }
  }
  return { overrideSet: new Set(outOfWindow.map((m) => m.id)) };
}
