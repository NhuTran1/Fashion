ALTER TABLE `addresses`
  ADD COLUMN `delivery_point` JSON NULL,
  ADD COLUMN `address_parts` JSON NULL;
