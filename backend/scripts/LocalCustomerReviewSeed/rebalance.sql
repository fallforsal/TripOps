-- Redistribute only the seven local seed bookings listed below.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;

IF DB_NAME() <> N'TripOps' OR @@SERVERNAME <> N'DESKTOP-LTR74PC'
    THROW 51100, 'This script may run only on the approved local TripOps database.', 1;

BEGIN TRY
    BEGIN TRANSACTION;
    CREATE TABLE #Moves (n int PRIMARY KEY, old_email nvarchar(256), new_email nvarchar(256), new_tour_id int);
    INSERT INTO #Moves VALUES
        (2,N'lightbearers.115+agencyangiang@gmail.com',N'lightbearers.115+agencyhanoi@gmail.com',75),
        (4,N'lightbearers.115+agencycamau@gmail.com',N'lightbearers.115+agencyhanoi@gmail.com',76),
        (6,N'lightbearers.115+agencycantho@gmail.com',N'lightbearers.115+agencyhanoi@gmail.com',77),
        (10,N'lightbearers.115+agencydongthap@gmail.com',N'lightbearers.115+agencydanang@gmail.com',87),
        (16,N'lightbearers.115+agencyhue@gmail.com',N'lightbearers.115+agencydanang@gmail.com',89),
        (22,N'lightbearers.115+agencylaocai@gmail.com',N'lightbearers.115+agencyhcm@gmail.com',98),
        (26,N'lightbearers.115+agencyvinhlong@gmail.com',N'lightbearers.115+agencylamdong@gmail.com',94);

    SELECT m.n,b.id booking_id,old_u.id old_agency_id,new_u.id new_agency_id,t.id new_tour_id,
           t.version,t.configuration_data,t.duration_days,t.baseprice unit_price,
           pc.participants,CONVERT(decimal(18,2),t.baseprice*pc.participants) new_total,
           ba.tour_completed_at
    INTO #Plan
    FROM #Moves m
    JOIN dbo.bookings b ON b.booking_code=CONCAT(N'BK261202R',RIGHT(CONCAT('000',m.n),3))
    JOIN dbo.booking_agencies ba ON ba.booking_id=b.id AND ba.is_host=1
    JOIN dbo.users old_u ON old_u.id=ba.agency_id AND old_u.email=m.old_email
    JOIN dbo.users new_u ON new_u.email=m.new_email
    JOIN dbo.tours t ON t.id=m.new_tour_id AND t.agency_id=new_u.id
      AND t.status=N'completed' AND t.visibility=N'public'
    CROSS APPLY (SELECT COUNT(*) participants FROM dbo.booking_participants p WHERE p.booking_id=b.id) pc
    WHERE b.status=N'Completed' AND b.payment_status=N'Paid'
      AND ba.settlement_status=N'OnHold' AND ba.auto_payout_at IS NULL
      AND EXISTS (SELECT 1 FROM dbo.feedbacks f WHERE f.booking_id=b.id AND f.agency_id=old_u.id)
      AND EXISTS (SELECT 1 FROM dbo.payment_transactions pt WHERE pt.booking_id=b.id AND pt.payment_method=N'LOCAL_SIMULATION');

    IF (SELECT COUNT(*) FROM #Plan)<>7
       OR EXISTS (SELECT 1 FROM #Plan WHERE unit_price<=0 OR participants<=0 OR configuration_data IS NULL OR tour_completed_at IS NULL)
       THROW 51101, 'The seven local seed bookings do not match the expected state.', 1;

    UPDATE b SET b.tour_id=p.new_tour_id,b.tour_version=ISNULL(p.version,1),
                 b.tour_configuration_data=p.configuration_data,
                 b.departure_date=DATEADD(day,1-ISNULL(p.duration_days,2),CONVERT(date,p.tour_completed_at)),
                 b.original_total_price=p.new_total,b.total_price=p.new_total
    FROM dbo.bookings b JOIN #Plan p ON p.booking_id=b.id;

    -- Passenger rows reference (booking_id, agency_id), so create the new host row first.
    INSERT INTO dbo.booking_agencies
        (booking_id,agency_id,is_host,original_amount,final_amount,platform_fee,net_payout,
         settlement_status,tour_completed_at,auto_payout_at,fee_percent,payout_note,created_at,updated_at)
    SELECT p.booking_id,p.new_agency_id,0,p.new_total,p.new_total,ROUND(p.new_total*0.1,0),
           p.new_total-ROUND(p.new_total*0.1,0),N'OnHold',p.tour_completed_at,NULL,10,
           N'Dữ liệu trình diễn trên database local; không chuyển tiền.',ba.created_at,ba.updated_at
    FROM #Plan p JOIN dbo.booking_agencies ba ON ba.booking_id=p.booking_id AND ba.agency_id=p.old_agency_id;

    UPDATE bp SET bp.agency_id=p.new_agency_id,bp.price=p.unit_price
    FROM dbo.booking_participants bp JOIN #Plan p ON p.booking_id=bp.booking_id;

    UPDATE pt SET pt.amount=p.new_total
    FROM dbo.payment_transactions pt JOIN #Plan p ON p.booking_id=pt.booking_id
    WHERE pt.payment_method=N'LOCAL_SIMULATION';

    UPDATE f SET f.agency_id=p.new_agency_id
    FROM dbo.feedbacks f JOIN #Plan p ON p.booking_id=f.booking_id;

    DELETE ba FROM dbo.booking_agencies ba JOIN #Plan p ON p.booking_id=ba.booking_id AND p.old_agency_id=ba.agency_id;

    UPDATE ba SET ba.is_host=1
    FROM dbo.booking_agencies ba JOIN #Plan p ON p.booking_id=ba.booking_id AND p.new_agency_id=ba.agency_id;

    -- Keep star ratings varied among agencies with just one completed trip.
    UPDATE f SET f.overall_rating=v.rating,f.agency_rating=v.rating
    FROM dbo.feedbacks f JOIN dbo.bookings b ON b.id=f.booking_id
    JOIN (VALUES (1,4),(5,4),(15,4),(21,4)) v(n,rating)
      ON b.booking_code=CONCAT(N'BK261202R',RIGHT(CONCAT('000',v.n),3));

    COMMIT TRANSACTION;
    SELECT COUNT(*) moved_bookings FROM #Plan;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
