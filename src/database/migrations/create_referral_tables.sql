-- Create referrals table
CREATE TABLE referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_code VARCHAR(20) NOT NULL UNIQUE,
  referrer_type VARCHAR(50) NOT NULL,
  referrer_id UUID NOT NULL,
  referrer_user_id UUID,
  referee_type VARCHAR(50) NOT NULL,
  referee_id UUID,
  status VARCHAR(50) NOT NULL DEFAULT 'pending',
  product_variant INT,
  referrer_reward_amount INT,
  district_reward_amount INT,
  confirmed_at TIMESTAMPTZ,
  referee_phone VARCHAR(20),
  referee_email VARCHAR(255),
  referee_district VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_referrer_user FOREIGN KEY (referrer_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX idx_referrals_referral_code ON referrals(referral_code);
CREATE INDEX idx_referrals_referrer_id ON referrals(referrer_id);
CREATE INDEX idx_referrals_referrer_code ON referrals(referrer_id, referral_code);
CREATE INDEX idx_referrals_referee_id ON referrals(referee_id);
CREATE INDEX idx_referrals_status ON referrals(status);

-- Create referral_reward_configs table
CREATE TABLE referral_reward_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_variant INT NOT NULL,
  referrer_type VARCHAR(50) NOT NULL,
  referrer_reward INT NOT NULL,
  district_reward INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  updated_by_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT unique_variant_referrer UNIQUE(product_variant, referrer_type)
);

-- Create referral_ledgers table
CREATE TABLE referral_ledgers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_id UUID NOT NULL,
  type VARCHAR(50) NOT NULL,
  recipient_id UUID NOT NULL,
  recipient_type VARCHAR(50) NOT NULL,
  amount INT NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'pending',
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_referral FOREIGN KEY (referral_id) REFERENCES referrals(id) ON DELETE CASCADE
);

CREATE INDEX idx_ledgers_recipient ON referral_ledgers(recipient_id, recipient_type);
CREATE INDEX idx_ledgers_referral ON referral_ledgers(referral_id);
CREATE INDEX idx_ledgers_status ON referral_ledgers(status);

-- Create referral_audit_logs table
CREATE TABLE referral_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referral_id UUID NOT NULL,
  admin_id UUID NOT NULL,
  action_type VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  reason TEXT NOT NULL,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_referral FOREIGN KEY (referral_id) REFERENCES referrals(id) ON DELETE CASCADE,
  CONSTRAINT fk_audit_admin FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX idx_audit_logs_referral ON referral_audit_logs(referral_id);
CREATE INDEX idx_audit_logs_admin_date ON referral_audit_logs(admin_id, created_at);
CREATE INDEX idx_audit_logs_action ON referral_audit_logs(action_type);

-- Insert default reward configurations
INSERT INTO referral_reward_configs (product_variant, referrer_type, referrer_reward, district_reward, is_active)
VALUES
  (1, 'individual', 200, 100, true),
  (2, 'individual', 250, 125, true),
  (3, 'individual', 300, 150, true),
  (4, 'individual', 350, 175, true),
  (5, 'individual', 400, 200, true),
  (6, 'individual', 450, 225, true),
  (7, 'individual', 500, 250, true),
  (8, 'individual', 550, 275, true),
  (9, 'individual', 600, 300, true),
  (10, 'individual', 700, 350, true),
  (1, 'district', 150, 0, true),
  (1, 'student', 100, 0, true);
