/**
 * Shared domain constants for TripSplit (used by both Node backend and browser UI).
 */

export const TRAVEL_MODES = Object.freeze({
  car: { id: 'car', label: 'Car / Cab', speedKmh: 55, icon: 'car' },
  bus: { id: 'bus', label: 'Bus', speedKmh: 45, icon: 'bus' },
  train: { id: 'train', label: 'Train', speedKmh: 72, icon: 'train' },
  flight: { id: 'flight', label: 'Flight', speedKmh: 650, icon: 'flight' },
  bike: { id: 'bike', label: 'Bike / Two-Wheeler', speedKmh: 40, icon: 'bike' },
  walk: { id: 'walk', label: 'Walking', speedKmh: 4.5, icon: 'walk' }
});

export const TRAVEL_MODE_LIST = Object.freeze(Object.values(TRAVEL_MODES));

export const EXPENSE_CATEGORIES = Object.freeze({
  food: { id: 'food', label: 'Food & Restaurant', color: '#d97706' },
  stay: { id: 'stay', label: 'Hotel & Room Booking', color: '#2563eb' },
  transport: { id: 'transport', label: 'Cab, Train & Flight', color: '#0f766e' },
  activities: { id: 'activities', label: 'Activities & Tickets', color: '#7c3aed' },
  shopping: { id: 'shopping', label: 'Shopping & Gear', color: '#db2777' },
  other: { id: 'other', label: 'Other', color: '#64748b' }
});

export const EXPENSE_CATEGORY_LIST = Object.freeze(Object.values(EXPENSE_CATEGORIES));

export const PLANNER_KINDS = Object.freeze({
  food: { id: 'food', label: 'Food & Dining', expenseCategory: 'food' },
  stay: { id: 'stay', label: 'Stay & Booking', expenseCategory: 'stay' },
  activity: { id: 'activity', label: 'Activity & Spot', expenseCategory: 'activities' },
  checklist: { id: 'checklist', label: 'Packing & Task', expenseCategory: 'other' }
});

export const PLANNER_KIND_LIST = Object.freeze(Object.values(PLANNER_KINDS));

export const PLANNER_STATUSES = Object.freeze({
  PLANNED: 'planned',
  BOOKED: 'booked',
  DONE: 'done'
});

export const CURRENCIES = Object.freeze({
  INR: { code: 'INR', symbol: '₹', name: 'Indian Rupee', minorFactor: 100, rateToInr: 1 },
  USD: { code: 'USD', symbol: '$', name: 'US Dollar', minorFactor: 100, rateToInr: 84.5 },
  EUR: { code: 'EUR', symbol: '€', name: 'Euro', minorFactor: 100, rateToInr: 91.2 },
  GBP: { code: 'GBP', symbol: '£', name: 'British Pound', minorFactor: 100, rateToInr: 107.4 },
  AED: { code: 'AED', symbol: 'AED ', name: 'UAE Dirham', minorFactor: 100, rateToInr: 23.0 },
  SGD: { code: 'SGD', symbol: 'S$', name: 'Singapore Dollar', minorFactor: 100, rateToInr: 63.0 },
  THB: { code: 'THB', symbol: '฿', name: 'Thai Baht', minorFactor: 100, rateToInr: 2.45 },
  JPY: { code: 'JPY', symbol: '¥', name: 'Japanese Yen', minorFactor: 1, rateToInr: 0.56 }
});

export const CURRENCY_LIST = Object.freeze(Object.values(CURRENCIES));

export const SPLIT_TYPES = Object.freeze({
  EQUAL: 'equal',
  EXACT: 'exact',
  SHARES: 'shares',
  SECTIONS: 'sections'
});

export const SECTION_MODES = Object.freeze({
  AUTO_EQUAL: 'auto_equal',
  AUTO_SHARES: 'auto_shares',
  MANUAL_EXACT: 'manual_exact'
});

export const MEMBER_ROLES = Object.freeze({
  ADMIN: 'admin',
  MEMBER: 'member'
});

export const MEMBER_STATUS = Object.freeze({
  ACTIVE: 'active',
  LEFT: 'left'
});

export const TRIP_STATUS = Object.freeze({
  ACTIVE: 'active',
  CLOSED: 'closed'
});

export const DEFAULT_TRAVEL_MODE = 'car';

export const LIMITS = Object.freeze({
  MAX_TEXT: 120,
  MAX_NOTES: 600,
  MAX_MEMBERS: 40,
  MAX_STOPS: 50,
  MAX_EXPENSES: 500,
  MAX_PLANNER_ITEMS: 200,
  MAX_SECTIONS: 20,
  MAX_AMOUNT_MAJOR: 10000000,
  MAX_BODY_BYTES: 131_072
});

export const API_LIMITS = Object.freeze({
  MAX_JSON_BODY_BYTES: 131_072,
  RATE_WINDOW_MS: 60_000,
  RATE_DEFAULT_MAX: 30,
  RATE_REGISTER_MAX: 20,
  RATE_LOGIN_MAX: 25,
  RATE_JOIN_MAX: 25,
  RATE_DEMO_MAX: 15,
  RATE_MAX_BUCKETS: 2000,
  SESSION_TTL_DAYS: 30,
  DEMO_SESSION_TTL_DAYS: 2,
  AI_CACHE_MAX: 100,
  AI_TIMEOUT_MS: 3500,
  AI_MAX_STOPS: 6
});

export const DB_LIMITS = Object.freeze({
  TRIP_LIST_LIMIT: 50,
  ACTIVITY_LOG_LIMIT: 40,
  PG_POOL_MAX_SERVERLESS: 3,
  PG_POOL_MAX_LOCAL: 8,
  PG_IDLE_TIMEOUT_MS: 10_000,
  PG_CONNECT_TIMEOUT_MS: 8000
});

export const COMMON_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
});

export const AUDIT_ACTIONS = Object.freeze({
  TRIP_CREATED: 'trip.created',
  TRIP_UPDATED: 'trip.updated',
  TRIP_CLOSED: 'trip.closed',
  TRIP_REOPENED: 'trip.reopened',
  TRIP_INVITE_TOGGLED: 'trip.invite_toggled',
  TRIP_CODE_ROTATED: 'trip.code_rotated',
  TRIP_DEMO_SEEDED: 'trip.demo_seeded',
  MEMBER_JOINED: 'member.joined',
  MEMBER_UPDATED: 'member.updated',
  STOP_ADDED: 'stop.added',
  STOP_UPDATED: 'stop.updated',
  STOP_REORDERED: 'stop.reordered',
  STOP_DELETED: 'stop.deleted',
  EXPENSE_ADDED: 'expense.added',
  EXPENSE_UPDATED: 'expense.updated',
  EXPENSE_DELETED: 'expense.deleted',
  PLANNER_ADDED: 'planner.added',
  PLANNER_UPDATED: 'planner.updated',
  PLANNER_DELETED: 'planner.deleted',
  SETTLEMENT_PAID: 'settlement.paid',
  SETTLEMENT_REVERTED: 'settlement.reverted'
});
