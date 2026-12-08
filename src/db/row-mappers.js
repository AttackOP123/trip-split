/**
 * Pure SQL row-to-domain object mappers for TripSplit entities.
 */

/**
 * Parses serialized bill sections JSON safely.
 * @param {unknown} raw
 * @returns {Array<object>}
 */
function parseSectionsJson(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Maps a `trips` SQL row to a camelCase trip entity.
 * @param {Record<string, unknown>} r
 * @returns {object}
 */
export function mapTripRow(r) {
  return {
    id: r.id,
    joinCode: r.join_code,
    name: r.name,
    origin: r.origin,
    destination: r.destination,
    startDate: r.start_date,
    endDate: r.end_date,
    baseCurrency: r.base_currency,
    budgetMinor: Number(r.budget_minor || 0),
    status: r.status,
    inviteEnabled: r.invite_enabled === undefined ? true : Boolean(r.invite_enabled),
    version: Number(r.version),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    closedAt: r.closed_at || null
  };
}

/**
 * Maps a `members` SQL row to a camelCase member entity.
 * @param {Record<string, unknown>} r
 * @returns {object}
 */
export function mapMemberRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    userId: r.user_id || null,
    name: r.name,
    role: r.role,
    status: r.status,
    joinedAt: r.joined_at,
    leftAt: r.left_at || null,
    tokenHash: r.token_hash,
    upiId: r.upi_id || '',
    createdAt: r.created_at
  };
}

/**
 * Maps a `stops` SQL row to a camelCase stop entity.
 * @param {Record<string, unknown>} r
 * @returns {object}
 */
export function mapStopRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    position: Number(r.position),
    name: r.name,
    arrivalAt: r.arrival_at || '',
    departureAt: r.departure_at || '',
    durationHours: Number(r.duration_hours || 0),
    notes: r.notes || '',
    travelModeToNext: r.travel_mode_to_next || '',
    createdBy: r.created_by || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

/**
 * Maps an `expenses` SQL row and its split rows to a camelCase expense entity.
 * @param {Record<string, unknown>} r
 * @param {Array<object>} splits
 * @returns {object}
 */
export function mapExpenseRow(r, splits) {
  return {
    id: r.id,
    tripId: r.trip_id,
    title: r.title,
    amountMinor: Number(r.amount_minor),
    originalAmountMinor: Number(r.original_amount_minor),
    originalCurrency: r.original_currency,
    exchangeRate: Number(r.exchange_rate),
    category: r.category,
    expenseDate: r.expense_date,
    paidBy: r.paid_by,
    splitType: r.split_type,
    isFixedCost: Boolean(r.is_fixed_cost),
    adminOverride: Boolean(r.admin_override),
    stopId: r.stop_id || null,
    venueName: r.venue_name || '',
    sections: parseSectionsJson(r.sections_json),
    notes: r.notes || '',
    createdBy: r.created_by || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    splits
  };
}

/**
 * Maps a `trip_items` SQL row to a camelCase planner item entity.
 * @param {Record<string, unknown>} r
 * @returns {object}
 */
export function mapPlannerItemRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    stopId: r.stop_id || null,
    kind: r.kind,
    title: r.title,
    estimatedMinor: Number(r.estimated_minor || 0),
    status: r.status,
    notes: r.notes || '',
    createdBy: r.created_by || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  };
}

/**
 * Maps a `settlement_payments` SQL row to a camelCase settlement record.
 * @param {Record<string, unknown>} r
 * @returns {object}
 */
export function mapSettlementPaymentRow(r) {
  return {
    id: r.id,
    tripId: r.trip_id,
    fromMemberId: r.from_member_id,
    toMemberId: r.to_member_id,
    amountMinor: Number(r.amount_minor || 0),
    method: r.method || 'upi',
    note: r.note || '',
    paidAt: r.paid_at,
    createdBy: r.created_by || null,
    createdAt: r.created_at
  };
}

/**
 * Maps a `users` SQL row to a public user profile (excluding `password_hash`).
 * @param {Record<string, unknown>} r
 * @returns {object}
 */
export function mapUserRow(r) {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    upiId: r.upi_id || '',
    createdAt: r.created_at
  };
}
