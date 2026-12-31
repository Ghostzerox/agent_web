DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM model_profiles) OR EXISTS (SELECT 1 FROM image_backend_settings)
     OR EXISTS (SELECT 1 FROM image_jobs) OR EXISTS (SELECT 1 FROM image_assets)
     OR EXISTS (SELECT 1 FROM local_gpu_leases WHERE holder IS NOT NULL) THEN
    RAISE EXCEPTION 'Local model/image data exists. Refusing destructive rollback; preserve backup and review migration before downgrading.';
  END IF;
END $$;
--> statement-breakpoint
DROP TABLE image_assets;
--> statement-breakpoint
DROP TABLE image_jobs;
--> statement-breakpoint
DROP TABLE image_backend_settings;
--> statement-breakpoint
DROP TABLE local_gpu_leases;
--> statement-breakpoint
DROP TABLE conversation_model_choices;
--> statement-breakpoint
DROP TABLE model_profiles;
