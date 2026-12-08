import { pgEnum } from 'drizzle-orm/pg-core';

/** `data_class` enum (A/B encrypted, C clear). */
export const dataClassEnum = pgEnum('data_class', ['A', 'B', 'C']);
/** `visibility` enum. */
export const visibilityEnum = pgEnum('visibility', ['family', 'personal']);
/** `member_role` enum. */
export const memberRoleEnum = pgEnum('member_role', ['admin', 'parent', 'child', 'caregiver', 'guest']);
/** `membership_status` enum. */
export const membershipStatusEnum = pgEnum('membership_status', ['active', 'suspended', 'left']);
/** `plan_tier` enum. */
export const planTierEnum = pgEnum('plan_tier', ['free', 'basic', 'advanced', 'premium']);
/** `plan_source` enum. */
export const planSourceEnum = pgEnum('plan_source', ['default', 'stripe', 'operator']);
/** `scope_kind` enum. */
export const scopeKindEnum = pgEnum('scope_kind', [
  'family',
  'house_technical',
  'house_guest',
  'resident',
  'personal',
  'vault_family',
  'vault_personal',
]);
/** `grantee_key` enum. */
export const granteeKeyEnum = pgEnum('grantee_key', ['account', 'vault', 'kiosk']);
/** `revision_op` enum. */
export const revisionOpEnum = pgEnum('revision_op', ['create', 'update', 'delete', 'restore']);
/** `actor_kind` enum. */
export const actorKindEnum = pgEnum('actor_kind', ['account', 'kiosk', 'integration', 'system', 'anonymous']);
/** `resident_kind` enum. */
export const residentKindEnum = pgEnum('resident_kind', ['adult', 'child', 'elderly']);
/** `kiosk_profile` enum. */
export const kioskProfileEnum = pgEnum('kiosk_profile', ['standard', 'elderly']);
/** How a family invitation is delivered. */
export const invitationDeliveryEnum = pgEnum('invitation_delivery', ['link', 'qr', 'email']);
/** Who a house manual entry is written for. */
export const guideAudienceEnum = pgEnum('guide_audience', ['guest', 'technical']);
/** Subject of a house manual entry. */
export const guideTopicEnum = pgEnum('guide_topic', [
  'wifi',
  'intercom',
  'gate',
  'parcels',
  'waste',
  'pets',
  'plants',
  'heating',
  'appliances',
  'rules',
  'check_in',
  'check_out',
  'other',
]);
/** Which supply a cutoff valve or switch controls. */
export const shutoffKindEnum = pgEnum('shutoff_kind', ['water', 'gas', 'electricity', 'boiler', 'other']);
/** Waste fraction collected by the municipality. */
export const wasteFractionEnum = pgEnum('waste_fraction', [
  'organic',
  'paper',
  'plastic',
  'glass',
  'metal',
  'residual',
  'bulky',
  'green',
  'other',
]);
/** Kind of a family contact. */
export const contactKindEnum = pgEnum('contact_kind', [
  'craftsman',
  'supplier',
  'doctor',
  'veterinarian',
  'neighbor',
  'emergency_service',
  'other',
]);
/** Kind of a household utility contract. */
export const utilityKindEnum = pgEnum('utility_kind', [
  'electricity',
  'gas',
  'water',
  'internet',
  'waste_tax',
  'heating',
  'other',
]);
/** How often a utility or subscription is billed. */
export const billingFrequencyEnum = pgEnum('billing_frequency', [
  'monthly',
  'bimonthly',
  'quarterly',
  'semiannual',
  'annual',
]);
/** Unit of consumption on a utility bill. */
export const consumptionUnitEnum = pgEnum('consumption_unit', ['kwh', 'smc', 'm3', 'gb']);
/** Category of a maintenance task. */
export const maintenanceCategoryEnum = pgEnum('maintenance_category', [
  'heating',
  'cooling',
  'plumbing',
  'electrical',
  'appliances',
  'structure',
  'roof',
  'garden',
  'safety',
  'cleaning',
  'other',
]);
/** Priority of a maintenance task. */
export const maintenancePriorityEnum = pgEnum('maintenance_priority', ['low', 'medium', 'high', 'urgent']);
/** Kind of a room inside a house. */
export const roomKindEnum = pgEnum('room_kind', [
  'kitchen',
  'living',
  'bedroom',
  'bathroom',
  'office',
  'laundry',
  'garage',
  'cellar',
  'attic',
  'garden',
  'balcony',
  'other',
]);
/** Kind of a closet, shelf or other storage unit. */
export const storageUnitKindEnum = pgEnum('storage_unit_kind', [
  'furniture',
  'wardrobe',
  'shelf',
  'drawer',
  'box',
  'container',
  'other',
]);
/** ABO blood group stored on the readable rescue card. */
export const bloodGroupEnum = pgEnum('blood_group', [
  'a_positive',
  'a_negative',
  'b_positive',
  'b_negative',
  'ab_positive',
  'ab_negative',
  'o_positive',
  'o_negative',
  'unknown',
]);
/** How a person moves, for the rescue card. */
export const mobilityEnum = pgEnum('mobility', ['independent', 'assisted', 'wheelchair', 'bedridden']);
/** Species of a pet. */
export const petSpeciesEnum = pgEnum('pet_species', [
  'dog',
  'cat',
  'bird',
  'fish',
  'rabbit',
  'rodent',
  'reptile',
  'horse',
  'other',
]);
/** One Italian annual tax item on a resident. */
export const taxItemKeyEnum = pgEnum('tax_item_key', [
  'declaration',
  'precompiled_return',
  'isee',
  'property_tax',
  'waste_tax',
  'income_tax_first_instalment',
  'income_tax_second_instalment',
]);
/** Progress of a tax checklist item. */
export const taxItemStatusEnum = pgEnum('tax_item_status', ['todo', 'in_progress', 'done', 'not_applicable']);
/** Which public page a printed code opens. */
export const publicationKindEnum = pgEnum('publication_kind', ['house_page', 'rescue_sheet']);
/** Activity of the family succession checklist. */
export const successionKindEnum = pgEnum('succession_kind', [
  'documents',
  'will',
  'notary',
  'titles',
  'declaration',
  'utility_transfers',
  'custom',
]);
/** Section of a family vault document. Personal sections are not created in this migration. */
export const vaultSectionEnum = pgEnum('vault_section', [
  'family_accounts',
  'mortgages',
  'credit_protection',
  'insurance_policies',
  'bills_and_cancellations',
  'digital_legacy',
]);
/** Who a caregiver handover note is written for. */
export const handoverAudienceEnum = pgEnum('handover_audience', ['family', 'guest']);

/** How a chore is assigned across residents. */
export const choreAssignmentEnum = pgEnum('chore_assignment', ['fixed', 'rotation']);

/** Parent decision state of a chore completion. */
export const choreCompletionStatusEnum = pgEnum('chore_completion_status', [
  'pending_approval',
  'approved',
  'rejected',
]);

/** Origin of a point ledger row. */
export const pointSourceEnum = pgEnum('point_source', ['chore', 'reward', 'manual', 'streak_bonus']);

/** Lifecycle of a reward redemption request. */
export const rewardRedemptionStatusEnum = pgEnum('reward_redemption_status', [
  'requested',
  'approved',
  'rejected',
  'fulfilled',
]);

/** Category of a family calendar appointment. */
export const calendarCategoryEnum = pgEnum('calendar_category', [
  'appointment',
  'school',
  'work',
  'health',
  'birthday',
  'holiday',
  'other',
]);

/** How a calendar event entered the family calendar. */
export const calendarSourceEnum = pgEnum('calendar_source', ['internal', 'ics_import']);

/** Lifecycle of a recipe URL import. */
export const recipeImportStatusEnum = pgEnum('recipe_import_status', [
  'queued',
  'running',
  'succeeded',
  'failed',
]);

/** Slot of a meal on the weekly plan. */
export const mealSlotEnum = pgEnum('meal_slot', ['breakfast', 'lunch', 'dinner', 'snack']);

/** High-level type of a finance ledger account. */
export const finAccountTypeEnum = pgEnum('fin_account_type', [
  'asset',
  'liability',
  'equity',
  'income',
  'expense',
]);

/** Concrete subtype of a finance ledger account. */
export const finAccountSubtypeEnum = pgEnum('fin_account_subtype', [
  'cash',
  'bank',
  'card',
  'savings',
  'piggy_bank',
  'loan',
  'mortgage',
  'investment',
  'currency_exchange',
  'opening_balance',
  'category',
]);

/** Clearing state of a finance transaction. */
export const finTransactionStatusEnum = pgEnum('fin_transaction_status', [
  'pending',
  'cleared',
  'reconciled',
]);

/** Cadence of a budget limit. */
export const finBudgetPeriodEnum = pgEnum('fin_budget_period', ['monthly', 'yearly']);

/** How a home-automation connection reaches the house. */
export const haConnectionKindEnum = pgEnum('ha_connection_kind', [
  'home_assistant_webhook',
  'home_assistant_api',
  'mqtt',
]);

/** Health of a home-automation connection. */
export const haConnectionStatusEnum = pgEnum('ha_connection_status', ['active', 'error', 'disabled']);

/** Kind of a home-automation device or entity. */
export const haDeviceKindEnum = pgEnum('ha_device_kind', [
  'temperature',
  'humidity',
  'power',
  'energy',
  'solar_production',
  'battery',
  'ev_charger',
  'water_leak',
  'smoke',
  'door_window',
  'motion',
  'alarm_panel',
  'lock',
  'other',
]);

/** Kind of a home-automation event. */
export const haEventKindEnum = pgEnum('ha_event_kind', [
  'alarm_triggered',
  'alarm_cleared',
  'leak_detected',
  'smoke_detected',
  'lock_locked',
  'lock_unlocked',
  'door_opened',
  'battery_low',
  'device_offline',
  'state_changed',
]);

/** Armed state of a house zone alarm. */
export const haZoneAlarmStateEnum = pgEnum('ha_zone_alarm_state', [
  'disarmed',
  'armed_home',
  'armed_away',
  'triggered',
]);

/** Lifecycle of a temporary smart-lock code. */
export const haLockCodeStatusEnum = pgEnum('ha_lock_code_status', ['active', 'revoked', 'expired']);

/** Lifecycle of a family ownership transfer. */
export const ownershipTransferStatusEnum = pgEnum('ownership_transfer_status', [
  'pending',
  'accepted',
  'cancelled',
  'expired',
]);
