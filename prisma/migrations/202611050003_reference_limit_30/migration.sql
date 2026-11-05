-- Increase the configurable ceiling; retain each existing model's actual configured capacity.
ALTER TABLE "ProviderModel" DROP CONSTRAINT "ProviderModel_reference_input";
ALTER TABLE "ProviderModel" ADD CONSTRAINT "ProviderModel_reference_input" CHECK (
  "imageInput" IN ('none','auto','base64','multipart') AND "maxReferenceImages" BETWEEN 1 AND 30
  AND ("imageInput" = 'none' OR protocol IN ('chat_completions','images_generations'))
  AND ("imageInput" <> 'multipart' OR protocol = 'images_generations')
);
ALTER TABLE "RequestReference" DROP CONSTRAINT "RequestReference_position_check";
ALTER TABLE "RequestReference" ADD CONSTRAINT "RequestReference_position_check" CHECK (position BETWEEN 0 AND 29);
ALTER TABLE "RequestMaterial" DROP CONSTRAINT "RequestMaterial_position_check";
ALTER TABLE "RequestMaterial" ADD CONSTRAINT "RequestMaterial_position_check" CHECK (position BETWEEN 0 AND 29);
