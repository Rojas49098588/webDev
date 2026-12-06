-- =====================================================================
-- Smart Children - database schema (MySQL 8)
--
-- Rules this schema follows (see Classes.txt and docs/backend-design.md):
-- * Every table has a numeric id (or the username) as its primary key.
--   Records point to each other by id, never by first/last name.
-- * Columns ending in _enc hold personal data encrypted by the server with
--   AES-256-GCM before it is stored (section 8 of the project description).
--   Columns ending in _lookup hold a keyed hash (HMAC-SHA256) of the email,
--   so "is this email already used?" works without decrypting every row.
-- * Nothing that matters for auditing is ever deleted: users, children and
--   caretaker links are archived with active = FALSE; requests keep their
--   status; attendance and payment rows cannot be deleted (triggers below).
-- =====================================================================

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS payment_allocations, payment_transactions, payment_records, attendance_records,
  remove_child_requests, add_child_request_medications, add_child_requests,
  remove_user_requests, account_requests, child_authorized_caretakers,
  authorized_caretakers, medications, children, users, admin;
SET FOREIGN_KEY_CHECKS = 1;

-- ---------- Accounts ----------

CREATE TABLE admin (
  username             VARCHAR(50)  PRIMARY KEY,
  password_hash        VARCHAR(100) NOT NULL,          -- bcrypt
  email_enc            TEXT         NOT NULL,
  must_change_password BOOLEAN      NOT NULL DEFAULT TRUE
);

-- Staff and caretakers. The address columns are NULL for staff (section 2.3).
CREATE TABLE users (
  username             VARCHAR(50)  PRIMARY KEY,
  first_name           VARCHAR(50)  NOT NULL,
  last_name            VARCHAR(50)  NOT NULL,
  role                 ENUM('staff', 'caretaker') NOT NULL,
  password_hash        VARCHAR(100) NOT NULL,
  must_change_password BOOLEAN      NOT NULL DEFAULT TRUE,
  email_enc            TEXT         NOT NULL,
  email_lookup         CHAR(64)     NOT NULL,
  phone_enc            TEXT         NOT NULL,
  street_enc           TEXT         NULL,
  city_enc             TEXT         NULL,
  state                CHAR(2)      NULL,
  zip_enc              TEXT         NULL,
  active               BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at          DATETIME     NULL,
  INDEX (email_lookup),
  INDEX (last_name, first_name)
);

-- ---------- Children ----------

CREATE TABLE children (
  child_id          INT AUTO_INCREMENT PRIMARY KEY,
  first_name        VARCHAR(50) NOT NULL,
  last_name         VARCHAR(50) NOT NULL,
  dob_enc           TEXT        NOT NULL,
  primary_caretaker VARCHAR(50) NOT NULL,
  active            BOOLEAN     NOT NULL DEFAULT TRUE,
  admitted_at       DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at       DATETIME    NULL,
  FOREIGN KEY (primary_caretaker) REFERENCES users(username),
  INDEX (last_name, first_name)
);

CREATE TABLE medications (
  medication_id    INT AUTO_INCREMENT PRIMARY KEY,
  child_id         INT  NOT NULL,
  name_enc         TEXT NOT NULL,
  dosage_enc       TEXT NOT NULL,
  frequency_enc    TEXT NOT NULL,
  instructions_enc TEXT NULL,
  FOREIGN KEY (child_id) REFERENCES children(child_id)
);

-- People a primary caretaker authorizes to drop off / pick up. No login.
CREATE TABLE authorized_caretakers (
  caretaker_id INT AUTO_INCREMENT PRIMARY KEY,
  first_name   VARCHAR(50) NOT NULL,
  last_name    VARCHAR(50) NOT NULL,
  email_enc    TEXT        NOT NULL,
  email_lookup CHAR(64)    NOT NULL,
  phone_enc    TEXT        NOT NULL,
  street_enc   TEXT        NOT NULL,
  city_enc     TEXT        NOT NULL,
  state        CHAR(2)     NOT NULL,
  zip_enc      TEXT        NOT NULL,
  added_by     VARCHAR(50) NOT NULL,              -- the primary caretaker
  created_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (added_by) REFERENCES users(username)
);

-- Which children each authorized caretaker may pick up. Removing a caretaker
-- sets active = FALSE so old attendance records still point at them.
CREATE TABLE child_authorized_caretakers (
  child_id     INT      NOT NULL,
  caretaker_id INT      NOT NULL,
  active       BOOLEAN  NOT NULL DEFAULT TRUE,
  added_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at   DATETIME NULL,
  PRIMARY KEY (child_id, caretaker_id),
  FOREIGN KEY (child_id) REFERENCES children(child_id),
  FOREIGN KEY (caretaker_id) REFERENCES authorized_caretakers(caretaker_id)
);

-- ---------- Request queues ----------
-- reviewed_by is a username of an admin (user requests) or staff member
-- (child requests). It has no foreign key because admins live in their own table.

CREATE TABLE account_requests (
  request_id       INT AUTO_INCREMENT PRIMARY KEY,
  first_name       VARCHAR(50) NOT NULL,
  last_name        VARCHAR(50) NOT NULL,
  role             ENUM('staff', 'caretaker') NOT NULL,
  email_enc        TEXT        NOT NULL,
  email_lookup     CHAR(64)    NOT NULL,
  phone_enc        TEXT        NOT NULL,
  street_enc       TEXT        NULL,
  city_enc         TEXT        NULL,
  state            CHAR(2)     NULL,
  zip_enc          TEXT        NULL,
  status           ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  submitted_at     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by      VARCHAR(50) NULL,
  reviewed_at      DATETIME    NULL,
  created_username VARCHAR(50) NULL,
  INDEX (status),
  INDEX (email_lookup)
);

CREATE TABLE remove_user_requests (
  request_id   INT AUTO_INCREMENT PRIMARY KEY,
  username     VARCHAR(50) NOT NULL,
  requested_by VARCHAR(50) NOT NULL,
  status       ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  submitted_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by  VARCHAR(50) NULL,
  reviewed_at  DATETIME    NULL,
  FOREIGN KEY (username) REFERENCES users(username),
  INDEX (status)
);

CREATE TABLE add_child_requests (
  request_id       INT AUTO_INCREMENT PRIMARY KEY,
  first_name       VARCHAR(50) NOT NULL,
  last_name        VARCHAR(50) NOT NULL,
  dob_enc          TEXT        NOT NULL,
  requested_by     VARCHAR(50) NOT NULL,          -- becomes the primary caretaker
  status           ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  submitted_at     DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by      VARCHAR(50) NULL,
  reviewed_at      DATETIME    NULL,
  created_child_id INT         NULL,
  FOREIGN KEY (requested_by) REFERENCES users(username),
  FOREIGN KEY (created_child_id) REFERENCES children(child_id),
  INDEX (status)
);

CREATE TABLE add_child_request_medications (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  request_id       INT  NOT NULL,
  name_enc         TEXT NOT NULL,
  dosage_enc       TEXT NOT NULL,
  frequency_enc    TEXT NOT NULL,
  instructions_enc TEXT NULL,
  FOREIGN KEY (request_id) REFERENCES add_child_requests(request_id)
);

CREATE TABLE remove_child_requests (
  request_id   INT AUTO_INCREMENT PRIMARY KEY,
  child_id     INT         NOT NULL,
  requested_by VARCHAR(50) NOT NULL,
  status       ENUM('pending', 'approved', 'rejected') NOT NULL DEFAULT 'pending',
  submitted_at DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by  VARCHAR(50) NULL,
  reviewed_at  DATETIME    NULL,
  FOREIGN KEY (child_id) REFERENCES children(child_id),
  FOREIGN KEY (requested_by) REFERENCES users(username),
  INDEX (status)
);

-- ---------- Attendance ----------
-- One row per drop-off or pickup. The person's name is copied in when the
-- record is made, so the record stays correct if that caretaker is removed
-- later. Exactly one of caretaker_username / authorized_caretaker_id is set.

CREATE TABLE attendance_records (
  record_id               INT AUTO_INCREMENT PRIMARY KEY,
  child_id                INT         NOT NULL,
  type                    ENUM('drop-off', 'pickup') NOT NULL,
  recorded_at             DATETIME    NOT NULL,     -- facility local time
  person_first_name       VARCHAR(50) NOT NULL,
  person_last_name        VARCHAR(50) NOT NULL,
  caretaker_username      VARCHAR(50) NULL,
  authorized_caretaker_id INT         NULL,
  recorded_by             VARCHAR(50) NULL,         -- NULL only for imported history
  medications_received    BOOLEAN     NULL,         -- drop-offs only (bonus 9.2)
  FOREIGN KEY (child_id) REFERENCES children(child_id),
  FOREIGN KEY (caretaker_username) REFERENCES users(username),
  FOREIGN KEY (authorized_caretaker_id) REFERENCES authorized_caretakers(caretaker_id),
  FOREIGN KEY (recorded_by) REFERENCES users(username),
  CHECK ((caretaker_username IS NULL) <> (authorized_caretaker_id IS NULL)),
  INDEX (recorded_at),
  INDEX (child_id, recorded_at)
);

-- ---------- Payments ----------
-- Balance is not stored: it is amount_due - amount_paid.

CREATE TABLE payment_records (
  payment_id  INT AUTO_INCREMENT PRIMARY KEY,
  child_id    INT           NOT NULL,
  due_on      DATE          NOT NULL,
  amount_due  DECIMAL(10,2) NOT NULL,
  amount_paid DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  paid_on     DATE          NULL,
  notes       TEXT          NULL,
  created_by  VARCHAR(50)   NULL,                  -- NULL only for imported history
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by  VARCHAR(50)   NULL,
  updated_at  DATETIME      NULL,
  FOREIGN KEY (child_id) REFERENCES children(child_id),
  FOREIGN KEY (created_by) REFERENCES users(username),
  CHECK (amount_due >= 0),
  CHECK (amount_paid >= 0 AND amount_paid <= amount_due)
);

-- One row per payment, and how it was split across bills. A payment is
-- applied to the child's oldest unpaid bill first, then the next one, so
-- paying $300 on a $250 bill clears it and puts $50 toward the next bill.
CREATE TABLE payment_transactions (
  transaction_id     INT AUTO_INCREMENT PRIMARY KEY,
  child_id           INT           NOT NULL,
  amount             DECIMAL(10,2) NOT NULL,
  paid_at            DATETIME      NOT NULL,
  paid_by            VARCHAR(50)   NOT NULL,
  source             ENUM('card', 'import') NOT NULL DEFAULT 'card',
  card_last4         CHAR(4)       NULL,            -- the only card data kept
  authorization_code VARCHAR(20)   NOT NULL,
  FOREIGN KEY (child_id) REFERENCES children(child_id),
  FOREIGN KEY (paid_by) REFERENCES users(username),
  CHECK (amount > 0)
);

CREATE TABLE payment_allocations (
  transaction_id INT           NOT NULL,
  payment_id     INT           NOT NULL,
  amount         DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (transaction_id, payment_id),
  FOREIGN KEY (transaction_id) REFERENCES payment_transactions(transaction_id),
  FOREIGN KEY (payment_id) REFERENCES payment_records(payment_id),
  CHECK (amount > 0)
);

-- ---------- Audit protection ----------
-- The database itself refuses to delete these rows, even if a bug or a
-- person with SQL access tries.

CREATE TRIGGER no_delete_attendance BEFORE DELETE ON attendance_records
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Attendance records are never deleted.';

CREATE TRIGGER no_delete_payments BEFORE DELETE ON payment_records
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment records are never deleted.';

CREATE TRIGGER no_delete_transactions BEFORE DELETE ON payment_transactions
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment transactions are never deleted.';

CREATE TRIGGER no_update_transactions BEFORE UPDATE ON payment_transactions
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment transactions are never changed.';

CREATE TRIGGER no_delete_allocations BEFORE DELETE ON payment_allocations
  FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment allocations are never deleted.';
