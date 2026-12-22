package model

import "gorm.io/gorm/clause"

// A process owns one monotonically updated snapshot per minute. The boot ID
// prevents two nodes (or a rapid restart with the same name) overwriting data.
type GatewayMetricMinute struct {
	Bucket  int64  `gorm:"primaryKey;autoIncrement:false"`
	BootID  string `gorm:"primaryKey;type:varchar(36)"`
	Payload []byte `gorm:"size:1048576;not null"`
}

func SaveGatewayMetricMinutes(rows []GatewayMetricMinute) error {
	if len(rows) == 0 {
		return nil
	}
	return DB.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "bucket"}, {Name: "boot_id"}}, DoUpdates: clause.AssignmentColumns([]string{"payload"})}).CreateInBatches(rows, 10).Error
}

func PruneGatewayMetricMinutes(before int64) error {
	return DB.Where("bucket < ?", before).Delete(&GatewayMetricMinute{}).Error
}

// Decode incrementally. A day of busy multi-node traffic must not be loaded
// as one giant JSON document just to render a trend.
func VisitGatewayMetricMinutes(from, until int64, visit func(GatewayMetricMinute) error) error {
	rows, err := DB.Model(&GatewayMetricMinute{}).Where("bucket >= ? AND bucket <= ?", from, until).Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var row GatewayMetricMinute
		if err := DB.ScanRows(rows, &row); err != nil {
			return err
		}
		if err := visit(row); err != nil {
			return err
		}
	}
	return rows.Err()
}
