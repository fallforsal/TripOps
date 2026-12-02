-- Local-only expansion: varied completed-trip counts, each agency between 2 and 10.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;

IF DB_NAME() <> N'TripOps' OR @@SERVERNAME <> N'DESKTOP-LTR74PC'
    THROW 51200, 'This script may run only on the approved local TripOps database.', 1;

BEGIN TRY
    BEGIN TRANSACTION;
    IF EXISTS (SELECT 1 FROM dbo.bookings WHERE booking_code LIKE N'BK261202S%')
        THROW 51201, 'Expansion bookings already exist.', 1;
    IF (SELECT COUNT(*) FROM dbo.users WHERE email LIKE N'lightbearers.115+customer%@gmail.com')<>10
        THROW 51202, 'Expected ten local customer accounts.', 1;

    CREATE TABLE #Targets (region nvarchar(40) PRIMARY KEY, target int NOT NULL);
    INSERT INTO #Targets VALUES
        (N'hanoi',10),(N'danang',7),(N'lamdong',8),(N'hcm',5),
        (N'quangninh',4),(N'khanhhoa',6),(N'hue',3),(N'laocai',2),
        (N'cantho',4),(N'camau',3),(N'angiang',2),(N'dongthap',2),(N'vinhlong',2);

    SELECT u.id agency_id,u.email,x.target,COUNT(b.id) current_count,x.target-COUNT(b.id) to_add
    INTO #Agencies
    FROM #Targets x
    JOIN dbo.users u ON u.email=CONCAT(N'lightbearers.115+agency',x.region,N'@gmail.com')
    LEFT JOIN dbo.booking_agencies ba ON ba.agency_id=u.id AND ba.is_host=1
    LEFT JOIN dbo.bookings b ON b.id=ba.booking_id AND b.status=N'Completed'
    GROUP BY u.id,u.email,x.target;
    IF (SELECT COUNT(*) FROM #Agencies)<>13
       OR EXISTS (SELECT 1 FROM #Agencies WHERE target<2 OR target>10 OR to_add<0)
       OR (SELECT SUM(to_add) FROM #Agencies)<>31
       THROW 51203, 'Unexpected starting counts or target counts.', 1;

    SELECT t.id tour_id,t.agency_id,t.name tour_name,t.duration_days,t.min_participants,t.baseprice,
           t.version,t.configuration_data,
           ROW_NUMBER() OVER (PARTITION BY t.agency_id ORDER BY t.id) tour_rank,
           COUNT(*) OVER (PARTITION BY t.agency_id) tour_count
    INTO #TourRanks
    FROM dbo.tours t JOIN #Agencies a ON a.agency_id=t.agency_id
    WHERE t.status=N'completed' AND t.visibility=N'public' AND ISNULL(t.is_request,0)=0;

    ;WITH numbers AS (
        SELECT n FROM (VALUES (1),(2),(3),(4),(5),(6),(7),(8),(9),(10)) v(n)
    )
    SELECT ROW_NUMBER() OVER (ORDER BY a.email,n.n) seq,a.agency_id,tr.tour_id,tr.tour_name,
           tr.duration_days,tr.min_participants participants,tr.baseprice unit_price,
           tr.version,tr.configuration_data
    INTO #Plan
    FROM #Agencies a JOIN numbers n ON n.n<=a.to_add
    JOIN #TourRanks tr ON tr.agency_id=a.agency_id AND tr.tour_rank=((n.n-1)%tr.tour_count)+1;

    IF (SELECT COUNT(*) FROM #Plan)<>31
       OR EXISTS (SELECT 1 FROM #Plan WHERE unit_price<=0 OR participants<=0 OR duration_days<=0 OR ISJSON(configuration_data)<>1)
       THROW 51204, 'Expansion plan has invalid tours.', 1;

    DECLARE @seq int=1,@tourId int,@agencyId nvarchar(450),@tourName nvarchar(500),
            @duration int,@participants int,@unitPrice decimal(18,2),@version int,
            @configuration nvarchar(max),@customerId nvarchar(450),@customerName nvarchar(200),
            @customerEmail nvarchar(256),@customerPhone nvarchar(20),@completedAt datetime2,
            @startDate date,@createdAt datetime2,@paidAt datetime2,@total decimal(18,2),
            @bookingId int,@code nvarchar(30),@rating int,@comment nvarchar(2000),@reply nvarchar(1000);

    WHILE @seq<=31
    BEGIN
        SELECT @tourId=tour_id,@agencyId=agency_id,@tourName=tour_name,
               @duration=duration_days,@participants=participants,@unitPrice=unit_price,
               @version=version,@configuration=configuration_data
        FROM #Plan WHERE seq=@seq;
        SELECT @customerId=id,@customerName=name,@customerEmail=email,@customerPhone=phone
        FROM (SELECT id,name,email,phone,ROW_NUMBER() OVER (ORDER BY email) n
              FROM dbo.users WHERE email LIKE N'lightbearers.115+customer%@gmail.com') c
        WHERE c.n=((@seq*7-1)%10)+1;
        SET @completedAt=DATEADD(hour,10+(@seq%5),CONVERT(datetime2,DATEADD(day,-(1+(@seq%4)),CONVERT(date,SYSUTCDATETIME()))));
        SET @startDate=DATEADD(day,1-@duration,CONVERT(date,@completedAt));
        SET @createdAt=DATEADD(day,-8,CONVERT(datetime2,@startDate));
        SET @paidAt=DATEADD(day,2,@createdAt);
        SET @total=@unitPrice*@participants;
        SET @code=CONCAT(N'BK261202S',RIGHT(CONCAT('000',@seq),3));
        SET @rating=IIF(@seq%3=0 OR @seq%7=0,4,5);
        SET @comment=CHOOSE((@seq%10)+1,
            N'Chuyến ',N'Tôi rất thích chuyến ',N'Gia đình tôi hài lòng với chuyến ',
            N'Hành trình ',N'Đoàn tôi có nhiều trải nghiệm thú vị trong chuyến ',
            N'Lịch trình của ',N'Tôi có ấn tượng tốt với chuyến ',N'Các điểm dừng trong ',
            N'Chúng tôi đã tận hưởng chuyến ',N'Chuyến đi ') + @tourName +
            CHOOSE((@seq%8)+1,
            N' được tổ chức đúng giờ, hướng dẫn viên hỗ trợ chu đáo.',
            N' có lịch trình hợp lý và đủ thời gian nghỉ ngơi.',
            N' mang lại nhiều trải nghiệm địa phương đáng nhớ.',
            N' có điểm tham quan đẹp và thông tin rõ ràng.',
            N' diễn ra suôn sẻ, bữa ăn phù hợp với đoàn.',
            N' có nhân viên nhiệt tình và chỗ ở sạch sẽ.',
            N' giúp cả đoàn có một kỳ nghỉ vui vẻ.',
            N' nhìn chung tốt; chúng tôi mong có thêm thời gian tự do.');
        SET @reply=CHOOSE((@seq%7)+1,
            N'Cảm ơn bạn đã chia sẻ trải nghiệm. Hẹn gặp lại bạn trong hành trình tới.',
            N'Rất vui khi đoàn có một chuyến đi đáng nhớ. Cảm ơn bạn đã đồng hành.',
            N'Cảm ơn đánh giá của bạn. Chúng tôi sẽ tiếp tục nâng cao chất lượng phục vụ.',
            N'Cảm ơn bạn đã tin tưởng lựa chọn tour của chúng tôi.',
            N'Chúng tôi rất vui khi lịch trình phù hợp với đoàn. Hẹn gặp lại bạn.',
            N'Cảm ơn bạn đã góp ý. Đội ngũ sẽ lưu ý để các chuyến sau tốt hơn.',
            N'Cảm ơn bạn. Sự hài lòng của khách luôn là động lực cho đội ngũ.');

        INSERT INTO dbo.bookings
            (booking_code,customer_id,tour_id,tour_version,tour_configuration_data,departure_date,
             contact_full_name,contact_phone,contact_email,payment_status,has_customization,
             original_total_price,total_price,status,created_at,updated_at)
        VALUES (@code,@customerId,@tourId,ISNULL(@version,1),@configuration,@startDate,
                @customerName,@customerPhone,@customerEmail,N'Paid',0,@total,@total,N'Completed',@createdAt,@completedAt);
        SET @bookingId=CONVERT(int,SCOPE_IDENTITY());

        INSERT INTO dbo.booking_agencies
            (booking_id,agency_id,is_host,original_amount,final_amount,platform_fee,net_payout,
             settlement_status,tour_completed_at,auto_payout_at,fee_percent,payout_note,created_at,updated_at)
        VALUES (@bookingId,@agencyId,1,@total,@total,ROUND(@total*0.1,0),@total-ROUND(@total*0.1,0),
                N'OnHold',@completedAt,NULL,10,N'Dữ liệu trình diễn trên database local; không chuyển tiền.',@createdAt,@completedAt);

        INSERT INTO dbo.payment_transactions
            (booking_id,transaction_code,payment_method,amount,status,payer_name,paid_at,created_at,review_note)
        VALUES (@bookingId,CONCAT(N'LOCAL-',@code),N'LOCAL_SIMULATION',@total,N'Success',@customerName,
                @paidAt,@paidAt,N'Giao dịch mô phỏng trên database local; không có tiền thật.');

        ;WITH guest_numbers AS
        (SELECT 0 n UNION ALL SELECT n+1 FROM guest_numbers WHERE n+1<@participants)
        INSERT INTO dbo.booking_participants
            (booking_id,agency_id,participant_index,is_primary,full_name,phone_number,tier_name,price,
             attendance_status,status,checked_at,created_at,updated_at)
        SELECT @bookingId,@agencyId,g.n,IIF(g.n=0,1,0),
               IIF(g.n=0,@customerName,CHOOSE(((g.n+@seq-1)%12)+1,
                   N'Nguyễn Thanh Tùng',N'Trần Bảo Ngọc',N'Lê Minh Quân',N'Phạm Thu Hương',
                   N'Võ Hoài An',N'Đặng Phương Linh',N'Bùi Quốc Khánh',N'Hoàng Thị Mai',
                   N'Đỗ Gia Bảo',N'Ngô Thảo Nhi',N'Phan Đức Anh',N'Vũ Khánh Vy')),
               IIF(g.n=0,@customerPhone,NULL),N'Người lớn',@unitPrice,N'CheckedIn',N'ACTIVE',
               @completedAt,@createdAt,@completedAt
        FROM guest_numbers g OPTION (MAXRECURSION 100);

        INSERT INTO dbo.feedbacks
            (booking_id,customer_id,agency_id,overall_rating,overall_comment,agency_rating,
             agency_reply,replied_at,status,created_at,updated_at)
        VALUES (@bookingId,@customerId,@agencyId,@rating,@comment,@rating,@reply,
                DATEADD(hour,4,@completedAt),N'Visible',DATEADD(hour,2,@completedAt),DATEADD(hour,4,@completedAt));
        SET @seq=@seq+1;
    END;
    COMMIT TRANSACTION;
    SELECT (SELECT COUNT(*) FROM #Plan) added_bookings,
           (SELECT COUNT(*) FROM #Agencies) agency_count,
           (SELECT SUM(target) FROM #Agencies) completed_target_total;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
