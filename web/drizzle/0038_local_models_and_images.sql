CREATE TABLE model_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL, provider text NOT NULL, base_url text NOT NULL, model text NOT NULL,
  auth_mode text NOT NULL CHECK (auth_mode IN ('none','bearer')), encrypted_api_key text,
  capabilities jsonb NOT NULL CHECK (jsonb_typeof(capabilities) = 'object'),
  enabled boolean NOT NULL DEFAULT true, version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((auth_mode = 'none' AND encrypted_api_key IS NULL) OR (auth_mode = 'bearer' AND encrypted_api_key IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX model_profiles_owner ON model_profiles(user_id);
--> statement-breakpoint
CREATE TABLE conversation_model_choices (
  conversation_id uuid PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id uuid REFERENCES model_profiles(id) ON DELETE RESTRICT,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);
--> statement-breakpoint
CREATE TABLE local_gpu_leases (
  resource text PRIMARY KEY, holder uuid, expires_at timestamptz NOT NULL
);
--> statement-breakpoint
INSERT INTO local_gpu_leases(resource, holder, expires_at) VALUES ('personal-gpu', NULL, to_timestamp(0));
--> statement-breakpoint
CREATE TABLE image_backend_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0)
);
--> statement-breakpoint
CREATE TABLE image_jobs (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES conversations(id) ON DELETE SET NULL,
  parent_message_id uuid REFERENCES messages(id) ON DELETE SET NULL,
  fingerprint text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','submitting','running','storing','succeeded','failed','cancelled','submission_unknown','attention_required')),
  upstream_id text, data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  backend_snapshot jsonb NOT NULL CHECK (jsonb_typeof(backend_snapshot) = 'object'),
  lease_owner uuid, lease_until timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX image_jobs_owner_created ON image_jobs(user_id, created_at);
--> statement-breakpoint
CREATE INDEX image_jobs_status ON image_jobs(status, created_at);
--> statement-breakpoint
CREATE TABLE image_assets (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id uuid NOT NULL UNIQUE REFERENCES image_jobs(id) ON DELETE RESTRICT,
  relative_path text NOT NULL, sha256 text NOT NULL, byte_size integer NOT NULL CHECK (byte_size > 0),
  width integer NOT NULL CHECK (width > 0), height integer NOT NULL CHECK (height > 0),
  mime text NOT NULL CHECK (mime = 'image/png'), created_at timestamptz NOT NULL DEFAULT now()
);
