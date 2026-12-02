-- One-time correction for the local TripOps database only.
SET QUOTED_IDENTIFIER ON;
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;
SET XACT_ABORT ON;

BEGIN TRY
    BEGIN TRANSACTION;
    IF @@SERVERNAME <> N'DESKTOP-LTR74PC' OR DB_NAME() <> N'TripOps'
        THROW 51000, 'Wrong database', 1;
    IF (SELECT COUNT(*) FROM bookings WHERE id IN (268,269,270,271) AND status = 'Cancelled') <> 4
        THROW 51001, 'Cancelled booking guard failed', 1;
    IF NOT EXISTS (SELECT 1 FROM bookings WHERE id = 272 AND booking_code = 'BK261201172548986'
                   AND status = 'Confirmed' AND payment_status = 'Unpaid' AND total_price = 100000)
        THROW 51002, 'Target booking guard failed', 1;
    IF NOT EXISTS (SELECT 1 FROM payment_requests WHERE id = 492 AND booking_id = 272
                   AND status = 'Pending' AND amount = 100000)
        THROW 51003, 'Payment request guard failed', 1;
    IF EXISTS (SELECT 1 FROM payment_transactions WHERE booking_id = 272 AND status = 'Success')
        THROW 51004, 'Target already has payment', 1;
    IF EXISTS (SELECT 1 FROM payment_transactions WHERE transaction_code = '2026120200000272')
        THROW 51005, 'Transaction reference already used', 1;

    DELETE FROM workflow_notifications WHERE BookingId IN (268,269,270,271);
    DELETE FROM booking_attraction_checkins WHERE booking_timeline_attraction_id IN
        (SELECT l.id FROM booking_locations l JOIN booking_timelines t ON t.id = l.booking_timeline_id
         WHERE t.booking_id IN (268,269,270,271));
    DELETE FROM booking_locations WHERE booking_timeline_id IN
        (SELECT id FROM booking_timelines WHERE booking_id IN (268,269,270,271));
    DELETE FROM booking_restaurants WHERE booking_timeline_id IN
        (SELECT id FROM booking_timelines WHERE booking_id IN (268,269,270,271));
    DELETE FROM contract_sign_sessions WHERE contract_id IN
        (SELECT id FROM booking_contracts WHERE booking_id IN (268,269,270,271));
    DELETE FROM booking_financial_changes WHERE booking_id IN (268,269,270,271);
    DELETE FROM payment_transactions WHERE booking_id IN (268,269,270,271);
    DELETE FROM payment_requests WHERE booking_id IN (268,269,270,271);
    DELETE FROM refund_requests WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_participants WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_assigned_guides WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_hotels WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_incidents WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_price_adjustments WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_quotations WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_supplier_requests WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_timelines WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_contracts WHERE booking_id IN (268,269,270,271);
    DELETE FROM complaints WHERE booking_id IN (268,269,270,271);
    DELETE FROM feedbacks WHERE booking_id IN (268,269,270,271);
    DELETE FROM booking_agencies WHERE booking_id IN (268,269,270,271);
    DELETE FROM bookings WHERE id IN (268,269,270,271);
    IF @@ROWCOUNT <> 4 THROW 51006, 'Delete count mismatch', 1;

    DECLARE @now datetime2 = SYSUTCDATETIME();
    UPDATE payment_requests SET status = 'Paid', paid_at = @now WHERE id = 492 AND booking_id = 272;
    INSERT INTO payment_transactions
        (booking_id, payment_request_id, transaction_code, payment_method, amount, status, payer_name, paid_at, created_at)
    SELECT 272, 492, '2026120200000272', 'DEMO', 100000, 'Success', contact_full_name, @now, @now
    FROM bookings WHERE id = 272;
    UPDATE bookings SET payment_status = 'Paid', status = 'InProgress', updated_at = @now WHERE id = 272;

    IF EXISTS (SELECT 1 FROM bookings WHERE id IN (268,269,270,271))
        THROW 51007, 'Old bookings still exist', 1;
    IF NOT EXISTS (SELECT 1 FROM bookings WHERE id = 272 AND payment_status = 'Paid' AND status = 'InProgress')
        THROW 51008, 'New booking status mismatch', 1;
    COMMIT TRANSACTION;
    SELECT id, booking_code, status, payment_status, departure_date, total_price FROM bookings WHERE id = 272;
    SELECT id, booking_id, amount, status, payment_method, transaction_code FROM payment_transactions WHERE booking_id = 272;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
