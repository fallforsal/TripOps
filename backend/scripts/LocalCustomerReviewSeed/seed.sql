-- Local-only showcase data. Payment rows are simulations, and payout is held.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;

IF DB_NAME() <> N'TripOps' OR @@SERVERNAME <> N'DESKTOP-LTR74PC'
    THROW 51000, 'This seed may run only on the approved local TripOps database.', 1;

BEGIN TRY
    BEGIN TRANSACTION;

    IF EXISTS (SELECT 1 FROM dbo.users WHERE email LIKE N'lightbearers.115+customer%@gmail.com')
        THROW 51001, 'Customer aliases already exist; refusing a duplicate seed.', 1;
    IF EXISTS (SELECT 1 FROM dbo.bookings WHERE booking_code LIKE N'BK261202R%')
        THROW 51002, 'Seed booking codes already exist.', 1;

    DECLARE @passwordHash nvarchar(max) =
        (SELECT password_hash FROM dbo.users WHERE email = N'lightbearers.115+agencyhanoi@gmail.com');
    IF @passwordHash IS NULL THROW 51003, 'Missing password hash source.', 1;

    CREATE TABLE #Customers (n int PRIMARY KEY, id nvarchar(450), name nvarchar(200), email nvarchar(256), phone nvarchar(20));
    INSERT INTO #Customers (n, id, name, email, phone)
    SELECT v.n, CONVERT(nvarchar(36), NEWID()), v.name,
           CONCAT(N'lightbearers.115+customer', RIGHT(CONCAT('0', v.n), 2), N'@gmail.com'),
           CONCAT(N'09000000', RIGHT(CONCAT('0', v.n), 2))
    FROM (VALUES
        (1,N'Nguyễn Minh Anh'), (2,N'Trần Quốc Bảo'), (3,N'Lê Thảo Vy'),
        (4,N'Phạm Gia Huy'), (5,N'Võ Ngọc Hà'), (6,N'Đặng Tuấn Kiệt'),
        (7,N'Bùi Khánh Linh'), (8,N'Hoàng Đức Long'), (9,N'Đỗ Phương Mai'),
        (10,N'Ngô Nhật Nam')) v(n,name);

    INSERT INTO dbo.users (id,name,email,phone,password_hash,role,is_verified,status,created_at,updated_at)
    SELECT id,name,email,phone,@passwordHash,N'Customer',1,N'Active',DATEADD(day,-40,SYSUTCDATETIME()),SYSUTCDATETIME()
    FROM #Customers;

    CREATE TABLE #Reviews (n int PRIMARY KEY, rating int NOT NULL, comment nvarchar(2000), reply nvarchar(1000));
    INSERT INTO #Reviews (n,rating,comment,reply) VALUES
    (1,5,N'Lịch trình rõ ràng, xe đón đúng giờ và các điểm tham quan được sắp xếp hợp lý.',N'Cảm ơn bạn đã dành thời gian đánh giá. Rất vui vì lịch trình phù hợp với chuyến đi của bạn.'),
    (2,5,N'Chuyến đi thuận lợi, hướng dẫn viên nhiệt tình. Thời gian tự do hơi ngắn nhưng nhìn chung rất ổn.',N'Cảm ơn bạn đã góp ý. Chúng tôi sẽ cân đối thêm thời gian tự do trong các hành trình sau.'),
    (3,5,N'Tôi thích cách điều phối đoàn và thông tin trước ngày khởi hành rất đầy đủ.',N'Cảm ơn bạn đã đồng hành và chia sẻ trải nghiệm cùng đội ngũ.'),
    (4,4,N'Các điểm dừng chân đẹp, bữa ăn hợp khẩu vị. Nếu có thêm thời gian chụp ảnh thì sẽ trọn vẹn hơn.',N'Cảm ơn góp ý của bạn. Chúng tôi sẽ lưu ý thêm thời gian tham quan tại các điểm nổi bật.'),
    (5,5,N'Gia đình tôi có một chuyến đi vui vẻ, mọi khâu từ đón khách đến lưu trú đều được hỗ trợ chu đáo.',N'Rất vui khi gia đình bạn có một chuyến đi đáng nhớ. Hẹn gặp lại trên hành trình khác.'),
    (6,5,N'Lịch trình khá thoải mái và dễ theo dõi. Khách sạn sạch, nhân viên hỗ trợ nhanh.',N'Cảm ơn bạn đã phản hồi. Chúng tôi sẽ tiếp tục cải thiện chất lượng phục vụ.'),
    (7,5,N'Điểm tham quan đúng như mô tả, không khí đoàn vui và hướng dẫn viên chăm sóc tốt.',N'Cảm ơn bạn đã tin tưởng lựa chọn hành trình của chúng tôi.'),
    (8,4,N'Thông tin tour minh bạch, di chuyển ổn. Một vài chặng đường dài nhưng trải nghiệm tổng thể tốt.',N'Cảm ơn nhận xét của bạn. Chúng tôi sẽ rà soát nhịp di chuyển để hành trình dễ chịu hơn.'),
    (9,5,N'Các hoạt động được tổ chức đúng giờ, tôi đặc biệt hài lòng với phần giới thiệu tại điểm đến.',N'Rất vui khi phần thuyết minh đã giúp bạn hiểu thêm về điểm đến. Cảm ơn bạn.'),
    (10,5,N'Đặt tour dễ, tư vấn nhanh và chuyến đi diễn ra suôn sẻ. Bữa ăn có thể đa dạng thêm.',N'Cảm ơn bạn đã góp ý về thực đơn. Chúng tôi sẽ làm việc thêm với các nhà hàng đối tác.'),
    (11,5,N'Cảnh đẹp, lịch trình vừa sức và cả đoàn có nhiều thời gian trải nghiệm địa phương.',N'Cảm ơn bạn đã chia sẻ. Hy vọng sớm được đón bạn trong chuyến đi tiếp theo.'),
    (12,4,N'Nhân viên xử lý các thay đổi nhỏ rất linh hoạt. Chuyến đi có chất lượng phù hợp với kỳ vọng.',N'Cảm ơn bạn đã ghi nhận. Đội ngũ rất vui khi đã hỗ trợ tốt cho đoàn.'),
    (13,4,N'Đây là một hành trình đáng nhớ; điểm đón rõ ràng, hướng dẫn viên thân thiện và đúng giờ.',N'Cảm ơn đánh giá của bạn. Sự hài lòng của khách là động lực cho đội ngũ.'),
    (14,4,N'Tour có nhiều điểm thú vị và các hoạt động được kết nối mạch lạc. Tôi mong bữa trưa kéo dài thêm chút.',N'Cảm ơn bạn đã nhắc đến thời gian nghỉ trưa. Chúng tôi sẽ điều chỉnh khi lên lịch trình.'),
    (15,5,N'Khâu chuẩn bị tốt, mọi người trong đoàn đều biết trước thời gian và địa điểm tập trung.',N'Cảm ơn bạn. Chúng tôi luôn cố gắng thông báo rõ ràng để khách yên tâm trước chuyến đi.'),
    (16,5,N'Đoàn được hỗ trợ chu đáo khi nhận phòng, các địa điểm tham quan cũng rất phù hợp.',N'Cảm ơn bạn đã chia sẻ nhận xét. Chúng tôi sẽ giữ chất lượng phục vụ ổn định.'),
    (17,5,N'Tôi hài lòng với trải nghiệm ẩm thực và cách sắp xếp thời gian giữa các điểm đến.',N'Rất vui khi bạn thích trải nghiệm ẩm thực trong tour. Cảm ơn bạn đã đồng hành.'),
    (18,4,N'Hành trình có nhịp độ vừa phải, giá cả rõ ràng. Một vài điểm dừng có thể ở lâu hơn.',N'Cảm ơn góp ý cụ thể của bạn. Chúng tôi sẽ xem lại thời lượng tại các điểm dừng.'),
    (19,5,N'Hướng dẫn viên am hiểu địa phương và hỗ trợ cả đoàn rất tận tình trong suốt chuyến đi.',N'Cảm ơn lời động viên của bạn. Chúng tôi sẽ chuyển phản hồi này đến hướng dẫn viên.'),
    (20,4,N'Phương tiện di chuyển sạch sẽ, giờ giấc nhìn chung đúng kế hoạch và điểm đến đẹp.',N'Cảm ơn bạn đã ghi nhận. Chúng tôi mong được đón bạn trong những hành trình tới.'),
    (21,5,N'Tôi thích sự kết hợp giữa tham quan và thời gian nghỉ ngơi, cả nhà đều thấy thoải mái.',N'Rất vui vì lịch trình phù hợp với gia đình bạn. Cảm ơn bạn đã chia sẻ.'),
    (22,4,N'Dịch vụ chăm sóc khách nhanh và rõ ràng. Buổi cuối hơi gấp nhưng vẫn có trải nghiệm tốt.',N'Cảm ơn bạn đã góp ý. Chúng tôi sẽ điều chỉnh khung giờ cuối tour hợp lý hơn.'),
    (23,5,N'Địa điểm đẹp, người dẫn đoàn thân thiện và những thông tin văn hóa rất thú vị.',N'Cảm ơn bạn đã đánh giá tích cực. Hẹn gặp lại bạn trong một hành trình mới.'),
    (24,5,N'Chuyến đi đúng mô tả, ăn uống ổn và mọi thay đổi đều được báo trước cho khách.',N'Cảm ơn bạn đã tin tưởng. Chúng tôi sẽ tiếp tục cập nhật thông tin kịp thời cho khách.'),
    (25,5,N'Từ lúc đặt đến khi kết thúc tour, tôi đều được hỗ trợ nhanh chóng và lịch sự.',N'Cảm ơn bạn đã dành lời khen cho đội ngũ. Mong sớm được phục vụ bạn lần nữa.'),
    (26,4,N'Nhìn chung là chuyến đi vui, lịch trình đa dạng. Tôi muốn có thêm lựa chọn món ăn địa phương.',N'Cảm ơn bạn. Chúng tôi sẽ bổ sung thêm lựa chọn ẩm thực địa phương trong các tour sau.');

    CREATE TABLE #Tours (n int PRIMARY KEY, tour_id int, agency_id nvarchar(450), tour_name nvarchar(500), duration_days int, participants int, unit_price decimal(18,2), version int, configuration_data nvarchar(max));
    ;WITH selected AS (
        SELECT t.*, ROW_NUMBER() OVER (PARTITION BY t.agency_id ORDER BY CHECKSUM(t.id,N'customer-review-seed-20261202'),t.id) rn
        FROM dbo.tours t JOIN dbo.users u ON u.id=t.agency_id
        WHERE u.email LIKE N'lightbearers.115+agency%@gmail.com'
          AND t.status=N'completed' AND t.visibility=N'public' AND ISNULL(t.is_request,0)=0
    )
    INSERT INTO #Tours (n,tour_id,agency_id,tour_name,duration_days,participants,unit_price,version,configuration_data)
    SELECT ROW_NUMBER() OVER (ORDER BY u.email,s.rn),s.id,s.agency_id,s.name,
           ISNULL(s.duration_days,2),ISNULL(s.min_participants,1),ISNULL(s.baseprice,0),ISNULL(s.version,1),s.configuration_data
    FROM selected s JOIN dbo.users u ON u.id=s.agency_id WHERE s.rn <= 2;
    IF (SELECT COUNT(*) FROM #Tours) <> 26 OR EXISTS (SELECT 1 FROM #Tours WHERE unit_price <= 0 OR participants <= 0 OR configuration_data IS NULL)
        THROW 51004, 'Expected two valid published tours for each of 13 agencies.', 1;

    DECLARE @n int=1, @tourId int, @agencyId nvarchar(450), @tourName nvarchar(500), @duration int,
            @participants int, @unitPrice decimal(18,2), @version int, @configuration nvarchar(max),
            @customerId nvarchar(450), @customerName nvarchar(200), @customerEmail nvarchar(256), @customerPhone nvarchar(20),
            @completedAt datetime2, @startDate date, @createdAt datetime2, @paidAt datetime2, @total decimal(18,2),
            @bookingId int, @code nvarchar(30), @rating int, @comment nvarchar(2000), @reply nvarchar(1000);

    WHILE @n <= 26
    BEGIN
        SELECT @tourId=tour_id,@agencyId=agency_id,@tourName=tour_name,@duration=duration_days,
               @participants=participants,@unitPrice=unit_price,@version=version,@configuration=configuration_data
        FROM #Tours WHERE n=@n;
        SELECT @customerId=id,@customerName=name,@customerEmail=email,@customerPhone=phone
        FROM #Customers WHERE n=((@n-1)%10)+1;
        SELECT @rating=rating,@comment=comment,@reply=reply FROM #Reviews WHERE n=@n;
        SET @completedAt=DATEADD(hour,10+(@n%4),CONVERT(datetime2,DATEADD(day,-(1+(@n%4)),CONVERT(date,SYSUTCDATETIME()))));
        SET @startDate=DATEADD(day,1-@duration,CONVERT(date,@completedAt));
        SET @createdAt=DATEADD(day,-8,CONVERT(datetime2,@startDate));
        SET @paidAt=DATEADD(day,2,@createdAt);
        SET @total=@unitPrice*@participants;
        SET @code=CONCAT(N'BK261202R',RIGHT(CONCAT('000',@n),3));

        INSERT INTO dbo.bookings
            (booking_code,customer_id,tour_id,tour_version,tour_configuration_data,departure_date,
             contact_full_name,contact_phone,contact_email,payment_status,has_customization,
             original_total_price,total_price,status,created_at,updated_at)
        VALUES (@code,@customerId,@tourId,@version,@configuration,@startDate,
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
               IIF(g.n=0,@customerName,CHOOSE(((g.n+@n-1)%12)+1,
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

        SET @n=@n+1;
    END;

    COMMIT TRANSACTION;
    SELECT (SELECT COUNT(*) FROM #Customers) customers,
           (SELECT COUNT(*) FROM #Tours) completed_bookings_and_reviews,
           (SELECT COUNT(DISTINCT agency_id) FROM #Tours) agencies;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
