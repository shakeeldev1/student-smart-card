-- Add referral commission fields to payments table
ALTER TABLE payments
  ADD COLUMN referral_channel VARCHAR(50),
  ADD COLUMN referral_partner_id UUID,
  ADD COLUMN referral_commission_amount INT,
  ADD COLUMN referral_id UUID;

-- Create indexes for new columns
CREATE INDEX idx_payments_referral_partner ON payments(referral_partner_id);
CREATE INDEX idx_payments_referral_id ON payments(referral_id);

-- Add referral reward fields to franchise_settings table
ALTER TABLE franchise_settings
  ADD COLUMN referral_reward_per_individual INT DEFAULT 0,
  ADD COLUMN referral_reward_per_district INT DEFAULT 0,
  ADD COLUMN referral_reward_per_student INT DEFAULT 0;

-- Comment on new columns
COMMENT ON COLUMN payments.referral_channel IS 'Commission channel for referral: referral_individual | referral_district | referral_student';
COMMENT ON COLUMN payments.referral_partner_id IS 'UUID of the referrer (individual/district/student) who earns the referral reward';
COMMENT ON COLUMN payments.referral_commission_amount IS 'Referral reward amount (PKR) frozen at confirmation';
COMMENT ON COLUMN payments.referral_id IS 'UUID of the referral record (for audit trail)';
COMMENT ON COLUMN franchise_settings.referral_reward_per_individual IS 'Flat referral reward in PKR for individual referrers per confirmed registration';
COMMENT ON COLUMN franchise_settings.referral_reward_per_district IS 'Flat referral reward in PKR for district referrers per confirmed registration';
COMMENT ON COLUMN franchise_settings.referral_reward_per_student IS 'Flat referral reward in PKR for student referrers per confirmed registration';
