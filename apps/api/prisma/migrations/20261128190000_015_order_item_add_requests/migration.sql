BEGIN;
CREATE TABLE order_item_add_requests (
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE ON UPDATE CASCADE,
  client_request_id UUID NOT NULL,
  request_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT order_item_add_requests_pkey PRIMARY KEY (order_id, client_request_id)
);
ALTER TABLE order_item_add_requests ENABLE ROW LEVEL SECURITY;
COMMIT;
