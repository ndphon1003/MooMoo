CREATE TABLE "menu_image_sources" (
  "menu_id" UUID NOT NULL REFERENCES "menus"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "image_id" UUID NOT NULL REFERENCES "plan_menu_images"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  PRIMARY KEY ("menu_id", "image_id")
);
CREATE INDEX "menu_image_sources_image_id_idx" ON "menu_image_sources"("image_id");
ALTER TABLE "menu_image_sources" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "menus" DROP CONSTRAINT "menus_processing_status_check";
ALTER TABLE "menus" ADD CONSTRAINT "menus_processing_status_check"
  CHECK ("processing_status" IN ('PENDING', 'PROCESSING', 'READY', 'FAILED', 'SUPERSEDED'));
