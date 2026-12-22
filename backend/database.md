// TripOps database schema, generated from the EF Core design-time model.
// Regenerate: dotnet run --project scripts/SchemaDoc

Table agency_advances {
  account_holder nvarchar(150)
  account_number nvarchar(50)
  agency_id nvarchar(36) [not null]
  amount decimal(12,2) [not null]
  bank_name nvarchar(100)
  bank_reference_code nvarchar(100)
  booking_agency_id int [not null]
  booking_id int [not null]
  created_at datetime2 [not null]
  created_by nvarchar(36)
  gateway_id nvarchar(100)
  id int [not null]
  method nvarchar(20) [not null]
  note nvarchar(500)
  reference nvarchar(60) [not null]
  stage int [not null]
  status nvarchar(30) [not null]
  transferred_at datetime2
  updated_at datetime2
}

Table agency_contract_templates {
  additional_terms nvarchar(max)
  agency_id nvarchar(36) [not null]
  cancellation_note nvarchar(2000)
  cancellation_tiers nvarchar(max) [not null]
  clauses nvarchar(max)
  created_at datetime2 [not null]
  id int [not null]
  is_active bit [not null]
  name nvarchar(120) [not null]
  updated_at datetime2 [not null]
}

Table agency_deposit_transactions {
  agency_id nvarchar(36) [not null]
  amount decimal(12,2) [not null]
  bank_reference_code nvarchar(100)
  checkout_url nvarchar(500)
  completed_at datetime2
  created_at datetime2 [not null]
  created_by nvarchar(36)
  expires_at datetime2
  id int [not null]
  kind nvarchar(20) [not null]
  method nvarchar(20) [not null]
  note nvarchar(500)
  order_code bigint
  repayment_id int
  status nvarchar(20) [not null]
  updated_at datetime2
}

Table agency_repayments {
  agency_id nvarchar(36) [not null]
  amount decimal(12,2) [not null]
  bank_reference_code nvarchar(100)
  booking_agency_id int [not null]
  booking_id int [not null]
  cancel_reason nvarchar(1000)
  checkout_url nvarchar(500)
  created_at datetime2 [not null]
  due_at datetime2 [not null]
  id int [not null]
  kind nvarchar(20) [not null]
  link_expires_at datetime2
  note nvarchar(500)
  order_code bigint
  paid_at datetime2
  paid_method nvarchar(20)
  reminders_sent int [not null]
  resolved_at datetime2
  resolved_by nvarchar(36)
  status nvarchar(20) [not null]
  updated_at datetime2
}

Table agency_suppliers {
  address nvarchar(500)
  agency_id nvarchar(36) [not null]
  area nvarchar(255)
  conditions nvarchar(2000)
  contact_email nvarchar(191)
  contact_name nvarchar(150)
  contact_phone nvarchar(30)
  created_at datetime2
  id int [not null]
  name nvarchar(255) [not null]
  notes nvarchar(2000)
  reference_price decimal(12,2)
  star_rating int
  status nvarchar(20) [not null]
  supplier_type nvarchar(20) [not null]
  updated_at datetime2
}

Table booking_agencies {
  agency_id nvarchar(36) [not null]
  auto_payout_at datetime2
  bank_reference_code nvarchar(100)
  booking_id int [not null]
  created_at datetime2
  debt_deducted decimal(12,2) [not null]
  fee_percent decimal(5,2)
  final_amount decimal(12,2) [not null]
  id int [not null]
  is_host bit
  net_payout decimal(12,2)
  original_amount decimal(12,2)
  payout_account_holder nvarchar(150)
  payout_account_number nvarchar(50)
  payout_attempts int [not null]
  payout_bank_name nvarchar(100)
  payout_gateway_id nvarchar(100)
  payout_method nvarchar(20)
  payout_note nvarchar(500)
  payout_reference nvarchar(60)
  payout_transferred_at datetime2
  platform_fee decimal(12,2)
  settled_by nvarchar(36)
  settlement_status nvarchar(30)
  tour_completed_at datetime2
  updated_at datetime2
}

Table booking_assigned_guides {
  agency_id nvarchar(36) [not null]
  assigned_at datetime2
  booking_id int [not null]
  guide_id nvarchar(36) [not null]
  id int [not null]
  notes nvarchar(max)
  role nvarchar(50)
}

Table booking_attraction_checkins {
  agency_id nvarchar(36) [not null]
  attendance_status nvarchar(30)
  booking_timeline_attraction_id int [not null]
  checked_at datetime2
  checked_out_at datetime2
  checkout_notes nvarchar(max)
  checkout_photo_proof_url nvarchar(max)
  created_at datetime2
  guide_id nvarchar(36) [not null]
  id int [not null]
  notes nvarchar(max)
  photo_proof_url nvarchar(max)
  updated_at datetime2
}

Table booking_contracts {
  booking_id int [not null]
  contract_no nvarchar(50) [not null]
  created_at datetime2
  id int [not null]
  review_note nvarchar(1000)
  reviewed_at datetime2
  reviewed_by nvarchar(36)
  sign_method nvarchar(20)
  signed_at datetime2
  signed_file_name nvarchar(260)
  signed_file_sha256 nvarchar(64)
  signed_file_type nvarchar(50)
  status nvarchar(30) [not null]
  total_amount decimal(12,2) [not null]
  version int [not null]
}

Table booking_financial_changes {
  agency_id nvarchar(36) [not null]
  amount decimal(19,2) [not null]
  booking_id int [not null]
  created_at datetime2 [not null]
  id int [not null]
  reason nvarchar(240) [not null]
  refund_request_id int
  request_key uniqueidentifier [not null]
  requested_by nvarchar(36) [not null]
  review_note nvarchar(240)
  reviewed_at datetime2
  reviewed_by nvarchar(36)
  status nvarchar(20) [not null]
}

Table booking_hotels {
  agency_id nvarchar(36)
  booking_id int [not null]
  created_at datetime2
  current_hotel_name nvarchar(255)
  current_stars int
  date_from datetime2
  date_to datetime2
  destination nvarchar(100) [not null]
  id int [not null]
  is_customized bit
  nights_count int
  original_hotel_name nvarchar(255) [not null]
  original_stars int
  price_difference decimal(12,2)
  provider_response nvarchar(max)
  service_id int
  status nvarchar(30)
  total_price decimal(12,2)
  updated_at datetime2
}

Table booking_incidents {
  agency_id nvarchar(36) [not null]
  booking_id int [not null]
  created_at datetime2
  description nvarchar(max) [not null]
  evidence_urls nvarchar(max)
  id int [not null]
  incident_type nvarchar(50)
  reported_by nvarchar(36) [not null]
  resolved_at datetime2
  title nvarchar(255) [not null]
  updated_at datetime2
}

Table booking_locations {
  agency_id nvarchar(36)
  attendance_status nvarchar(50)
  booking_timeline_id int [not null]
  current_location_name nvarchar(255)
  customer_note nvarchar(max)
  guide_id nvarchar(36)
  id int [not null]
  is_customized bit
  original_location_name nvarchar(255) [not null]
  price_difference decimal(12,2)
  status nvarchar(30)
  time datetime2
}

Table booking_participants {
  agency_id nvarchar(36) [not null]
  assigned_guide_id nvarchar(36)
  attendance_status nvarchar(50)
  booking_id int [not null]
  checked_at datetime2
  checked_by nvarchar(36)
  created_at datetime2
  creation_key uniqueidentifier
  date_of_birth date
  full_name nvarchar(150) [not null]
  gender nvarchar(20)
  id int [not null]
  identity_card_number nvarchar(50)
  is_primary bit [not null]
  note nvarchar(max)
  participant_index int [not null]
  phone_number nvarchar(30)
  price decimal(12,2) [not null]
  restaurant_note nvarchar(max)
  roommate_note nvarchar(max)
  status nvarchar(20)
  status_note nvarchar(max)
  tier_name nvarchar(100)
  updated_at datetime2
}

Table booking_price_adjustments {
  adjusted_by nvarchar(36) [not null]
  adjustment_amount decimal(12,2) [not null]
  agency_id nvarchar(36)
  booking_id int [not null]
  created_at datetime2
  id int [not null]
  new_total_price decimal(12,2) [not null]
  previous_total_price decimal(12,2) [not null]
  reason nvarchar(max) [not null]
}

Table booking_quotations {
  accepted_at datetime2
  agency_profit decimal(12,2) [not null]
  booking_id int [not null]
  created_at datetime2 [not null]
  estimated_sale decimal(12,2) [not null]
  id int [not null]
  lines_json nvarchar(max) [not null]
  NumberOfGuests int [not null]
  PaymentPolicy nvarchar(max) [not null]
  PlanSnapshotJson nvarchar(max) [not null]
  reason nvarchar(1000) [not null]
  sale_total decimal(12,2) [not null]
  sent_at datetime2
  status nvarchar(30) [not null]
  total_cost decimal(12,2) [not null]
  tour_id int [not null]
  tour_version int [not null]
  ValidUntil datetime2
  version int [not null]
}

Table booking_restaurants {
  agency_id nvarchar(36)
  booking_timeline_id int [not null]
  created_at datetime2
  current_restaurant_name nvarchar(255)
  date_service date
  id int [not null]
  is_customized bit [not null]
  meal_type nvarchar(20) [not null]
  original_restaurant_name nvarchar(255) [not null]
  price_difference decimal(12,2)
  provider_response nvarchar(max)
  service_id int
  status nvarchar(30)
  time datetime2
  total_price decimal(12,2)
  updated_at datetime2
}

Table booking_supplier_requests {
  agency_supplier_id int
  AvailabilityConfirmed bit [not null]
  AvailableQuantity decimal(19,2)
  booking_id int [not null]
  created_at datetime2 [not null]
  estimated_cost decimal(12,2) [not null]
  HoldUntil datetime2
  id int [not null]
  note nvarchar(1000)
  parent_request_id int
  participant_indices_json nvarchar(max)
  PriceConfirmed bit [not null]
  provider_id nvarchar(36)
  quantity decimal(12,2) [not null]
  quoted_cost decimal(12,2)
  ReplyDeadline datetime2
  responded_at datetime2
  ResponseHistoryJson nvarchar(max) [not null]
  service_date_from datetime2
  service_date_to datetime2
  service_id int
  service_name nvarchar(255) [not null]
  slot_key nvarchar(100) [not null]
  status nvarchar(30) [not null]
  unit nvarchar(30) [not null]
}

Table booking_timelines {
  booking_id int [not null]
  created_at datetime2
  day_number int [not null]
  description nvarchar(max)
  id int [not null]
  title nvarchar(255) [not null]
}

Table bookings {
  AcceptedQuotationId int
  booking_code nvarchar(50) [not null]
  cancel_reason nvarchar(max)
  cancelled_at datetime2
  contact_email nvarchar(191) [not null]
  contact_full_name nvarchar(150) [not null]
  contact_note nvarchar(max)
  contact_phone nvarchar(30) [not null]
  contract_terms_snapshot nvarchar(max)
  created_at datetime2
  customer_id nvarchar(36)
  departure_date date [not null]
  design_request_id int
  has_customization bit
  id int [not null]
  original_total_price decimal(12,2)
  payment_status nvarchar(30)
  status nvarchar(20)
  total_price decimal(12,2) [not null]
  tour_configuration_data nvarchar(max)
  tour_id int
  tour_version int [not null]
  updated_at datetime2
}

Table business_profiles {
  approved_at datetime2
  bank_account_holder nvarchar(150)
  bank_account_number nvarchar(50)
  bank_account_updated_at datetime2
  bank_name nvarchar(100)
  business_address nvarchar(max)
  business_license_url nvarchar(max)
  business_name nvarchar(255)
  created_at datetime2
  deposit_balance decimal(12,2) [not null]
  deposit_required decimal(12,2) [not null]
  description nvarchar(max)
  id int [not null]
  LogoUrl nvarchar(max)
  rejection_reason nvarchar(max)
  status nvarchar(50)
  tax_code nvarchar(50)
  updated_at datetime2
  user_id nvarchar(36) [not null]
}

Table chat_attachments {
  created_at datetime2
  file_name nvarchar(255) [not null]
  file_size int
  file_type nvarchar(50)
  file_url nvarchar(max) [not null]
  id int [not null]
  message_id int [not null]
  thumbnail_url nvarchar(max)
}

Table chat_conversations {
  created_at datetime2
  id int [not null]
  last_message_at datetime2
  last_message_content nvarchar(max)
  last_message_sender_id nvarchar(36)
  pair_high nvarchar(36)
  pair_low nvarchar(36)
  status nvarchar(20) [not null]
  updated_at datetime2
  user_one_id nvarchar(36) [not null]
  user_two_id nvarchar(36) [not null]
}

Table chat_messages {
  client_message_id uniqueidentifier
  content nvarchar(max) [not null]
  content_type nvarchar(20) [not null]
  context_data nvarchar(max)
  conversation_id int [not null]
  created_at datetime2
  design_request_id int
  id int [not null]
  is_deleted bit
  is_edited bit
  is_read bit
  read_at datetime2
  reply_to_message_id int
  sender_id nvarchar(36) [not null]
  updated_at datetime2
}

Table complaints {
  admin_id nvarchar(36)
  admin_notes nvarchar(max)
  agency_id nvarchar(36)
  agency_responded_at datetime2
  agency_response nvarchar(max)
  booking_id int
  complaint_type nvarchar(20) [not null]
  created_at datetime2
  customer_id nvarchar(36) [not null]
  deleted_at datetime2
  description nvarchar(max) [not null]
  evidence_urls nvarchar(max)
  id int [not null]
  reason_code nvarchar(50) [not null]
  resolved_at datetime2
  status nvarchar(30)
  subject nvarchar(255) [not null]
  updated_at datetime2
}

Table contract_sign_sessions {
  completed_at datetime2
  contract_id int [not null]
  created_at datetime2
  expires_at datetime2 [not null]
  id int [not null]
  otp_attempts int [not null]
  otp_expires_at datetime2
  otp_hash nvarchar(64)
  otp_send_count int [not null]
  otp_sent_at datetime2
  signer_ip nvarchar(45)
  signer_user_agent nvarchar(300)
  token_hash nvarchar(64) [not null]
}

Table feedbacks {
  agency_comment nvarchar(max)
  agency_id nvarchar(36) [not null]
  agency_rating int [not null]
  agency_reply nvarchar(max)
  booking_id int [not null]
  created_at datetime2
  customer_id nvarchar(36) [not null]
  id int [not null]
  images nvarchar(max)
  overall_comment nvarchar(max)
  overall_rating int [not null]
  replied_at datetime2
  status nvarchar(30)
  updated_at datetime2
}

Table guide_profiles {
  bio nvarchar(max)
  created_at datetime2 [not null]
  experience_years smallint [not null]
  languages nvarchar(max) [not null]
  routes nvarchar(max) [not null]
  specialties nvarchar(max) [not null]
  suspended_at datetime2
  suspended_reason nvarchar(2000)
  updated_at datetime2 [not null]
  user_id nvarchar(36) [not null]
}

Table notification_device_tokens {
  CreatedAt datetime2 [not null]
  Id int [not null]
  LastSeenAt datetime2 [not null]
  Platform nvarchar(12) [not null]
  Token nvarchar(512) [not null]
  UserId nvarchar(36) [not null]
}

Table password_reset_codes {
  code_hash nvarchar(64) [not null]
  created_at datetime2 [not null]
  expires_at datetime2 [not null]
  failed_attempts int [not null]
  id int [not null]
  used_at datetime2
  user_id nvarchar(36) [not null]
}

Table payment_requests {
  amount decimal(12,2) [not null]
  beneficiary_agency_id nvarchar(36)
  booking_id int [not null]
  created_at datetime2
  created_by nvarchar(36)
  credit_amount decimal(19,2) [not null]
  description nvarchar(255) [not null]
  due_at datetime2
  due_date date
  id int [not null]
  paid_at datetime2
  QuotationId int
  stage nvarchar(20)
  status nvarchar(30)
}

Table payment_transactions {
  amount decimal(12,2) [not null]
  booking_id int [not null]
  checkout_url nvarchar(1000)
  created_at datetime2
  expires_at datetime2
  gateway_link_id nvarchar(100)
  gateway_response_code nvarchar(10)
  gateway_transaction_no nvarchar(100)
  id int [not null]
  paid_at datetime2
  payer_name nvarchar(150)
  payment_method nvarchar(50) [not null]
  payment_proof_url nvarchar(max)
  payment_request_id int
  review_note nvarchar(500)
  status nvarchar(30)
  transaction_code nvarchar(100) [not null]
}

Table refund_requests {
  approved_refund_amount decimal(12,2)
  booking_id int [not null]
  completed_at datetime2
  created_at datetime2
  evidence_urls nvarchar(max)
  id int [not null]
  original_paid_amount decimal(12,2) [not null]
  reason nvarchar(50) [not null]
  reason_detail nvarchar(max) [not null]
  refund_account_holder nvarchar(150)
  refund_account_number nvarchar(50)
  refund_bank_name nvarchar(100)
  refund_fee decimal(12,2)
  rejection_reason nvarchar(max)
  requested_by nvarchar(36) [not null]
  review_note nvarchar(max)
  reviewed_at datetime2
  reviewed_by nvarchar(36)
  status nvarchar(30) [not null]
}

Table services {
  amenities nvarchar(max)
  capacity int
  category nvarchar(50) [not null]
  created_at datetime2
  description nvarchar(max)
  full_address nvarchar(500)
  hidden_reason nvarchar(max)
  id int [not null]
  images nvarchar(max)
  is_paused bit [not null]
  latitude decimal(10,8)
  longitude decimal(11,8)
  name nvarchar(255) [not null]
  operating_hours nvarchar(100)
  policies nvarchar(max)
  price decimal(12,2) [not null]
  price_from decimal(12,2)
  price_to decimal(12,2)
  PriceUnit nvarchar(max)
  provider_id nvarchar(36) [not null]
  province nvarchar(100) [not null]
  rating decimal(3,2)
  rejection_reason nvarchar(max)
  star_rating int
  status nvarchar(30)
  street nvarchar(255)
  sub_category nvarchar(100)
  thumbnail_url nvarchar(max) [not null]
  updated_at datetime2
  ward nvarchar(100)
}

Table system_bank_accounts {
  account_holder nvarchar(150) [not null]
  account_number nvarchar(50) [not null]
  bank_code nvarchar(30) [not null]
  bank_name nvarchar(150) [not null]
  branch nvarchar(150)
  created_at datetime2
  id int [not null]
  is_default bit
  notes nvarchar(max)
  status nvarchar(20)
  updated_at datetime2
  updated_by nvarchar(36)
}

Table system_commission_configs {
  applied_from datetime2
  commission_rate decimal(5,2) [not null]
  created_at datetime2
  created_by nvarchar(36) [not null]
  id int [not null]
  is_active bit
  note nvarchar(max)
}

Table tour_design_request_agencies {
  agency_id nvarchar(36) [not null]
  archived_at datetime2
  assigned_at datetime2 [not null]
  communication_notes nvarchar(max)
  id int [not null]
  is_host bit [not null]
  request_id int [not null]
  responded_at datetime2
  stage_area nvarchar(255) [not null]
  status varchar(20) [not null]
  suggested_budget decimal(12,2)
}

Table tour_design_requests {
  agency_id nvarchar(36)
  budget_per_person decimal(12,2)
  business_name nvarchar(255)
  close_reason nvarchar(2000)
  closed_at datetime2
  contact_email nvarchar(191) [not null]
  contact_name nvarchar(150) [not null]
  contact_phone nvarchar(30) [not null]
  created_at datetime2
  departure_date date [not null]
  departure_province_code nvarchar(30)
  destination nvarchar(255) [not null]
  hotel_rating_requirement nvarchar(50)
  id int [not null]
  InitialChangesJson nvarchar(max)
  number_of_participants int
  rejection_reason nvarchar(2000)
  responded_at datetime2
  return_date date
  Revision int [not null]
  SourceSnapshotJson nvarchar(max)
  SourceTourId int
  special_requirements nvarchar(max)
  status nvarchar(50)
  updated_at datetime2
  user_id nvarchar(36)
}

Table tour_hotels {
  address nvarchar(max)
  agency_id nvarchar(36)
  agency_supplier_id int
  created_at datetime2
  destination_name nvarchar(255) [not null]
  hotel_name nvarchar(255) [not null]
  id int [not null]
  is_default bit
  nights_count int
  price_difference decimal(12,2)
  service_id int
  star_rating int
  supplier_snapshot nvarchar(max)
  supplier_source nvarchar(20)
  tour_id int [not null]
  updated_at datetime2
}

Table tour_pricing_tiers {
  agency_id nvarchar(36) [not null]
  display_order int
  id int [not null]
  max_age int
  min_age int
  price decimal(12,2)
  tier_name nvarchar(100)
  tour_id int [not null]
}

Table tour_provinces {
  created_at datetime2
  id int [not null]
  province_code nvarchar(32) [not null]
  tour_id int [not null]
}

Table tour_request_offer_agencies {
  agency_id nvarchar(36) [not null]
  assigned_at datetime2 [not null]
  communication_notes nvarchar(max)
  id int [not null]
  is_host bit [not null]
  responded_at datetime2
  stage_area nvarchar(255) [not null]
  status varchar(20) [not null]
  suggested_budget decimal(12,2)
  tour_request_offer_id int [not null]
  version_number int [not null]
}

Table tour_request_offers {
  agency_id nvarchar(36) [not null]
  created_at datetime2 [not null]
  id int [not null]
  note nvarchar(2000)
  plan_json nvarchar(max)
  price_per_guest decimal(12,2)
  quoted_at datetime2
  revision int [not null]
  sent_at datetime2
  status varchar(20) [not null]
  tour_design_request_id int [not null]
  updated_at datetime2 [not null]
}

Table tour_restaurants {
  agency_id nvarchar(36)
  agency_supplier_id int
  created_at datetime2
  description nvarchar(max)
  id int [not null]
  is_default bit [not null]
  meal_type nvarchar(20) [not null]
  price_difference decimal(12,2) [not null]
  restaurant_name nvarchar(255) [not null]
  service_id int
  supplier_snapshot nvarchar(max)
  supplier_source nvarchar(20)
  time datetime2
  tour_timeline_id int [not null]
  updated_at datetime2
}

Table tour_timeline {
  day_number int [not null]
  description nvarchar(max)
  id int [not null]
  title nvarchar(255)
  tour_id int [not null]
}

Table tour_version_agencies {
  agency_id nvarchar(36) [not null]
  assigned_at datetime2 [not null]
  communication_notes nvarchar(max)
  id int [not null]
  is_host bit [not null]
  responded_at datetime2
  stage_area nvarchar(255) [not null]
  status varchar(20) [not null]
  suggested_budget decimal(12,2)
  tour_version_id int [not null]
}

Table tour_versions {
  change_note nvarchar(max)
  created_at datetime2
  created_by nvarchar(36)
  id int [not null]
  NumberOfGuests int
  price decimal(12,2)
  restored_from_version int
  shared_at datetime2
  shared_by nvarchar(36)
  tour_id int [not null]
  tour_snapshot nvarchar(max) [not null]
  version int [not null]
}

Table tourist_locations {
  agency_id nvarchar(36)
  id int [not null]
  name_location nvarchar(max)
  time datetime2
  tour_timeline_id int [not null]
}

Table tours {
  agency_id nvarchar(36) [not null]
  baseprice decimal(12,2)
  change_note nvarchar(max)
  cloned_from_tour_id int
  configuration_data nvarchar(max)
  created_at datetime2
  departure_location nvarchar(max)
  design_request_id int
  duration_days int
  duration_nights int
  duration_tour nvarchar(max)
  exclusions nvarchar(max)
  has_draft_changes bit [not null]
  highlights nvarchar(max)
  id int [not null]
  image_urls nvarchar(max)
  inclusions nvarchar(max)
  is_ai_generated bit
  is_request bit
  location nvarchar(max)
  max_participants int
  message nvarchar(max)
  min_participants int
  name nvarchar(255)
  operation_period nvarchar(255)
  policies nvarchar(max)
  revision int [not null]
  shared_version int
  status nvarchar(50)
  thumbnail_urls nvarchar(max)
  tour_code nvarchar(50) [not null]
  travel_style nvarchar(30)
  updated_at datetime2
  version int
  visibility nvarchar(50)
}

Table users {
  address_line nvarchar(255)
  agency_id nvarchar(36)
  AgencyAiSubscribed bit [not null]
  avatar nvarchar(500)
  bank_account_holder nvarchar(150)
  bank_account_number nvarchar(50)
  bank_account_updated_at datetime2
  bank_name nvarchar(150)
  BannedAt datetime2
  BanReason nvarchar(max)
  created_at datetime2 [not null]
  email nvarchar(191) [not null]
  id nvarchar(36) [not null]
  is_verified bit [not null]
  must_change_password bit [not null]
  name nvarchar(150) [not null]
  organization_name nvarchar(200)
  password_changed_at datetime2
  password_hash nvarchar(255)
  phone nvarchar(30)
  province_code nvarchar(10)
  province_name nvarchar(100)
  role nvarchar(50) [not null]
  status nvarchar(30) [not null]
  updated_at datetime2 [not null]
  ward_code nvarchar(10)
  ward_name nvarchar(150)
}

Table workflow_notifications {
  BookingId int
  CreatedAt datetime2 [not null]
  DispatchAttempts int [not null]
  DispatchClaimedUntil datetime2
  DispatchedAt datetime2
  Id int [not null]
  Message nvarchar(1000) [not null]
  ReadAt datetime2
  RequestId int
  UserId nvarchar(36) [not null]
}

