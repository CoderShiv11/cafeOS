-- Store AES-256-GCM encrypted QR token so admins can re-view/download active table QRs anytime
ALTER TABLE public.table_qr_tokens
  ADD COLUMN IF NOT EXISTS encrypted_token text;
