use chrono::{DateTime, FixedOffset, NaiveDate, NaiveDateTime, TimeZone, Utc};

pub fn vietnam_offset() -> FixedOffset {
    FixedOffset::east_opt(7 * 60 * 60).expect("Vietnam UTC offset is valid")
}

pub fn vietnam_now() -> DateTime<FixedOffset> {
    Utc::now().with_timezone(&vietnam_offset())
}

// Browser datetime-local values carry no offset. Interpret those values in
// Vietnam rather than relabelling the wall-clock time as UTC.
pub fn parse_datetime_ms(value: &str) -> Option<i64> {
    let value = value.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(value) {
        return Some(dt.timestamp_millis());
    }
    for format in ["%Y-%m-%dT%H:%M", "%Y-%m-%dT%H:%M:%S"] {
        if let Ok(dt) = NaiveDateTime::parse_from_str(value, format) {
            return vietnam_offset().from_local_datetime(&dt).single()
                .map(|dt| dt.timestamp_millis());
        }
    }
    if value.len() == 10 {
        let date = NaiveDate::parse_from_str(value, "%Y-%m-%d").ok()?;
        return vietnam_offset().from_local_datetime(&date.and_hms_opt(0, 0, 0)?).single()
            .map(|dt| dt.timestamp_millis());
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_local_time_matches_explicit_vietnam_offset() {
        assert_eq!(parse_datetime_ms("2026-11-29T10:00"), parse_datetime_ms("2026-11-29T10:00:00+07:00"));
        assert_eq!(parse_datetime_ms("2026-11-29T10:00"), parse_datetime_ms("2026-11-29T03:00:00Z"));
    }

    #[test]
    fn date_only_is_midnight_in_vietnam() {
        assert_eq!(parse_datetime_ms("2026-11-29"), parse_datetime_ms("2026-11-28T17:00:00Z"));
    }

    #[test]
    fn invalid_dates_and_suffixes_are_rejected() {
        for value in ["", "2026-02-30", "2026-11-29garbage", "2026-11-29T25:00"] {
            assert!(parse_datetime_ms(value).is_none(), "{value}");
        }
    }
}
