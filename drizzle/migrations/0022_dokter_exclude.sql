-- Doctors hidden from every schedule display (left the clinic but still in SIMRS jadwal).
-- Set from admin Pengaturan; SIMRS tables are not changed.
CREATE TABLE IF NOT EXISTS `dokter_exclude` (
  `kd_dokter` VARCHAR(20) NOT NULL PRIMARY KEY,
  `nama` VARCHAR(100) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Rollback:
-- DROP TABLE `dokter_exclude`;
