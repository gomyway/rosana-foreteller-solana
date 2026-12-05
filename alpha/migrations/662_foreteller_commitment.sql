-- Ref T8831. Each Foreteller forecast or abstention committed on Solana devnet as a Memo transaction carrying
-- sha256(record). record is the exact canonical JSON hashed (venue contract, quote and its read time, probability
-- or abstention, forecast time, sources digest): no person and no question text, so the ledger can be public.
CREATE TABLE IF NOT EXISTS foreteller_commitment (
    id bigserial PRIMARY KEY,
    hash text NOT NULL UNIQUE,
    record text NOT NULL,
    event_key text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'committed')),
    signature text,
    signer text,
    attempts integer NOT NULL DEFAULT 0,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    sent_at timestamptz,
    committed_at timestamptz,
    retry_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS foreteller_commitment_pending ON foreteller_commitment(retry_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS foreteller_commitment_ledger ON foreteller_commitment(id DESC) WHERE status = 'committed';
GRANT ALL ON foreteller_commitment TO trading;
GRANT USAGE, SELECT ON SEQUENCE foreteller_commitment_id_seq TO trading;
