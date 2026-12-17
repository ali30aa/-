'use strict';
/* Wassalni passenger i18n: first-open language gate + full English UI.
   Merchant/dish names and addresses stay as entered (skip selectors). */
(() => {
  const KEY = 'wassalni-lang';
  const D = {
    'وصلني':'Wassalni','وصلني — مشاوير وتوصيل':'Wassalni — Rides & Delivery',
    'لحظة… نستعيد جلستك':'One moment… restoring your session','خريطة':'Map','القائمة':'Menu',
    'مشاوير وتوصيل — اختر خدمتك':'Rides & delivery — choose a service','أهلاً بك':'Welcome',
    'ابحث عن منتج، مطعم، أو وجهة':'Search for a product, restaurant, or destination',
    'مسح البحث':'Clear search','بحث شامل':'Search','الخدمات':'Services','تكسي':'Taxi',
    'سيارة بسعر ثابت تعرفه قبل التأكيد':'A car at a fixed price you know before confirming',
    'توصيل مطاعم':'Restaurant delivery','أكل لبابك':'Food to your door','سوبر ماركت':'Supermarket',
    'مقاضي البيت':'Home groceries','بين المحافظات':'Intercity','مشاوير طويلة':'Long trips',
    'عروض الإدارة':'Offers','أماكني المفضلة':'My favourite places','وجهات سابقة':'Previous destinations',
    'التنقل الرئيسي':'Main navigation','الرئيسية':'Home','طلباتي':'My orders','المحفظة':'Wallet','حسابي':'My account',
    'أهلاً بك في وصلني':'Welcome to Wassalni','مشاويرك داخل العراق بسعر ثابت تعرفه قبل ما تأكّد':'Your rides across Iraq at a fixed price you know before you confirm',
    'تسجيل الدخول':'Log in','حساب جديد':'New account','رقم الهاتف':'Phone number','كلمة السر':'Password','دخول':'Log in',
    'نسيت كلمة السر؟':'Forgot your password?','استعادة كلمة السر بكود تحقق يصلك إلى رقم هاتفك المسجل.':'Reset your password with a verification code sent to your registered phone.',
    'كلمة السر الجديدة':'New password','٦ أحرف على الأقل':'At least 6 characters','كود التحقق':'Verification code',
    'إعادة إرسال الكود':'Resend code','إرسال كود التحقق':'Send verification code','رجوع لتسجيل الدخول':'Back to log in',
    'الاسم الكامل':'Full name','مثال: أحمد محمد':'e.g. Ahmed Mohammed','إنشاء الحساب':'Create account',
    'هل أنت سائق؟':'Are you a driver?','افتح تطبيق السائق':'Open the driver app',
    'خطّط مشوارك':'Plan your ride','نقطة الانطلاق والوجهة':'Pickup point and destination',
    'نقطة الانطلاق':'Pickup point','موقعي':'My location','الخريطة':'Map','إلى أين؟ ابحث عن مكان أو حي':'Where to? Search for a place or area',
    'تبديل النقطتين':'Swap points','أماكن مفضلة محفوظة':'Saved favourite places',
    'اختر فئة الرحلة':'Choose ride class','السعر ثابت — تدفع ما تراه هنا':'Fixed price — you pay what you see here',
    'مجدولة':'Scheduled','موعد الانطلاق':'Departure time','طريقة الدفع':'Payment method','نقداً':'Cash',
    'للسائق عند الوصول':'Pay the driver on arrival','الرصيد: —':'Balance: —','سوبر كي':'SuperQi',
    'ادفع الآن عبر بوابة QiCard':'Pay now via the QiCard gateway','عندك رمز خصم؟ أدخله هنا':'Have a promo code? Enter it here',
    'تطبيق':'Apply','المجموع الثابت':'Fixed total','اطلب الآن':'Request now','رجوع':'Back',
    'جارٍ البحث عن أقرب سائق':'Finding your nearest driver','نرسل طلبك إلى السائقين المتصلين قربك الآن':'Sending your request to drivers online near you now',
    'إتمام الدفع بسوبر كي':'Complete SuperQi payment','إلغاء الطلب':'Cancel request',
    'تعذّر العثور على سائق حالياً':'No driver found right now','حاول مرة أخرى بعد قليل أو غيّر الفئة.':'Try again shortly or change the ride class.',
    'حاول مرة أخرى':'Try again','تغيير الفئة أو الوجهة':'Change class or destination',
    'تمت جدولة رحلتك':'Your ride is scheduled',
    'سنبدأ البحث عن سائق عند موعد الانطلاق، وسيصلك إشعار هنا عند قبول سائق. يمكنك إلغاؤها من الرئيسية في أي وقت قبل الموعد.':'We will start finding a driver at departure time and notify you here when one accepts. You can cancel from Home any time before then.',
    'تمام':'OK','إلغاء الرحلة المجدولة':'Cancel scheduled ride','سائقك في الطريق':'Your driver is on the way',
    'الأجرة':'Fare','اتصال أونلاين':'Online call','هاتفي':'Phone','مراسلة':'Message','مشاركة':'Share','طوارئ':'Emergency',
    'إلغاء الرحلة':'Cancel ride','وصلت بالسلامة':'You have arrived safely','تقييم الرحلة':'Rate your ride',
    'تعليق اختياري عن الرحلة':'Optional comment about the ride','إرسال التقييم':'Submit rating','تخطي':'Skip',
    'المطاعم':'Restaurants','المتاجر':'Stores','ابحث بالاسم أو الصنف…':'Search by name or category…','الكل':'All',
    'ابحث في القائمة…':'Search the menu…','المنتجات':'Products','القائمة':'Menu','غير متوفر':'Unavailable',
    'أضف':'Add','حذف من السلة':'Remove from cart','السلة':'Cart','السلة فارغة':'Your cart is empty',
    'راجع طلبك وأكّده':'Review and confirm your order','عنوان التوصيل':'Delivery address',
    'العنوان بالتفصيل: الحي، الشارع، أقرب نقطة دالة':'Detailed address: area, street, nearest landmark',
    'اختر على الخريطة':'Pick on map','موقعي الحالي':'My current location','ملاحظة عامة للطلب (اختيارية)':'General order note (optional)',
    'مثال: اتصل عند الوصول':'e.g. Call on arrival','مجموع الأصناف':'Items subtotal','رسم التوصيل':'Delivery fee',
    'المجموع':'Total','تأكيد الطلب':'Confirm order','نقداً عند الاستلام':'Cash on delivery',
    'تفاصيل الطلب والمبلغ والدفع':'Order, amount and payment details','دليل الخريطة':'Map legend',
    'قائمة الحساب':'Account menu','زائر':'Guest','المحفظة:':'Wallet:','رحلاتي':'My rides','طلباتي (توصيل)':'My orders (delivery)',
    'محفظتي ومعاملاتي':'My wallet & transactions','الدعم':'Support','واتساب الدعم':'WhatsApp support',
    'تفعيل إشعارات الطلبات':'Enable order notifications','تثبيت التطبيق على الهاتف':'Install the app on your phone',
    'تطبيق السائق':'Driver app','شروط الاستخدام':'Terms of use','سياسة الإلغاء والاسترداد':'Cancellation & refund policy',
    'سياسة الخصوصية':'Privacy policy','تسجيل الخروج':'Log out','وصلني — مشاوير وتوصيل داخل العراق':'Wassalni — rides & delivery across Iraq',
    'إغلاق':'Close','السائق':'Driver','مراسلة داخل الرحلة':'In-ride messaging','إغلاق المراسلة':'Close messaging',
    'اكتب رسالتك للسائق…':'Write a message to your driver…','إرسال':'Send','الطوارئ والسلامة':'Emergency & safety',
    'إذا كنت في خطر اتصل فوراً، أو شارك موقعك الحالي مع من تثق به.':'If you are in danger, call immediately or share your live location with someone you trust.',
    'الشرطة':'Police','الإسعاف':'Ambulance','الدفاع المدني':'Civil defence','مشاركة موقعي الحالي الآن':'Share my live location now',
    'نسخ إحداثيات موقعي':'Copy my location coordinates','اختر النقطة على الخريطة':'Pick the point on the map',
    'حرّك الخريطة حتى يستقر الدبوس على المكان المطلوب':'Move the map until the pin sits on the place you want',
    'إلغاء':'Cancel','تأكيد النقطة':'Confirm point','حدّد نقطة الانطلاق بالدبوس':'Set your pickup point with the pin',
    'حدّد المقصد بالدبوس':'Set your destination with the pin','حدّد عنوان التوصيل بالدبوس':'Set the delivery address with the pin',
    'تأكيد نقطة الانطلاق':'Confirm pickup point','تأكيد المقصد':'Confirm destination','تأكيد عنوان التوصيل':'Confirm delivery address',
    'بحث أو مفضلة بدلاً من الدبوس':'Search or favourites instead','جارٍ تحديد العنوان…':'Finding the address…',
    'تعديل الانطلاق بالدبوس':'Edit pickup with pin','تعديل المقصد بالدبوس':'Edit destination with pin',
    'اقتصادية':'Economy','سوبر':'Super','بلس VIP':'Plus VIP','الأوفر لتنقلاتك اليومية':'Best value for daily trips',
    'سيارات أحدث وراحة أكثر':'Newer cars, more comfort','واسعة وفاخرة للمشاوير المهمة':'Spacious and luxurious for important trips',
    'سيارة':'Car','دراجة نارية':'Motorbike','جديد':'New','تكسيك':'Your taxi','بيتك':'Your home','الوجهة':'Destination',
    'د.ع':'IQD','كم':'km','دقيقة':'min','دقائق':'min','صنف':'item','أصناف':'items','نتيجة':'results',
    'مفتوح الآن':'Open now','مغلق الآن':'Closed now','التوصيل مشمول في الأسعار':'Delivery included in prices',
    'شامل التوصيل':'Delivery included','مشمول في الأسعار':'Included in prices','الحد الأدنى':'Minimum order',
    'يبعد':'away','جارٍ البحث…':'Searching…','جارٍ البحث عن الأماكن…':'Searching places…','جارٍ التحميل…':'Loading…',
    'جارٍ حسابه…':'Calculating…','لحظة…':'One moment…','أهلاً':'Hello','أهلاً بعودتك':'Welcome back',
    'سائق متصل الآن':'driver online now','سائقين متصلين الآن':'drivers online now','سائق متصل':'driver online','سائقين متصلين':'drivers online',
    'قبل سائق رحلتك':'A driver accepted your ride','سائقك في الطريق إليك':'Your driver is on the way to you',
    'سائقك وصل':'Your driver has arrived','رحلتك جارية، طريق السلامة':'Your ride is under way — safe travels',
    'قبل سائق مشوارك':'A driver accepted your ride','مشوارك جارٍ':'Your ride is under way','مشوارك جارٍ الآن':'Your ride is under way now',
    'مشوارك بانتظار إتمام الدفع':'Your ride is awaiting payment','وصول السائق المتوقع إليك':'Driver arrival estimate',
    'المسافة المتبقية':'Distance remaining','نحو':'about','تقديري':'estimated','من مسار الطريق':'from the road route',
    'قُبل الطلب':'Accepted','في الطريق إليك':'On the way to you','وصل السائق':'Driver arrived','الرحلة جارية':'Ride under way','وصلت':'Arrived',
    'تم استلام الطلب':'Order received','بانتظار موافقة المطعم/المتجر':'Waiting for restaurant/store approval',
    'جاري تحضير الطلب':'Preparing your order','في انتظار الدلفري':'Waiting for the courier',
    'الدلفري في طريقه إلى المطعم/المتجر':'Courier is heading to the restaurant/store','استلم الدلفري طلبك':'Courier picked up your order',
    'الطلب في طريقه إليك':'Your order is on its way to you','وصل الدلفري إليك':'Courier has arrived','تم توصيل طلبك':'Your order was delivered',
    'تم التوصيل':'Delivered','أُلغي الطلب':'Order cancelled','أُلغي هذا الطلب':'This order was cancelled','أُلغيت الرحلة':'Ride cancelled',
    'الدلفري':'Courier','الدلفري لم يُسند بعد':'No courier assigned yet','الدلفري عند بابك الآن':'The courier is at your door now',
    'طلبك قيد المعالجة':'Your order is being processed','مراحل الطلب':'Order stages','مباشر':'Live',
    'جارٍ البحث عن سائق':'Finding a driver','تعذّر العثور على سائق':'No driver found','رحلة مجدولة':'Scheduled ride',
    'بانتظار إتمام الدفع':'Awaiting payment','قبل السائق رحلتك':'Driver accepted your ride','السائق في الطريق إليك':'Driver is on the way to you',
    'السائق وصل':'Driver arrived','اكتملت الرحلة':'Ride completed','مفتوحة':'Open','مغلقة':'Closed','متصل':'Online','غير متصل':'Offline',
    'قيد المراجعة':'Under review','معتمدة':'Approved','مرفوضة':'Rejected','محظور':'Banned','موقوف':'Suspended',
    'لا رحلات بعد':'No rides yet','عندما تكمل أول مشوار معنا ستجده هنا بتفاصيله وسعره.':'When you complete your first ride with us, you will find it here with its details and price.',
    'لا طلبات توصيل بعد':'No delivery orders yet','طلباتك من المطاعم والسوبر ماركت ستظهر هنا بحالتها ومجموعها.':'Your restaurant and supermarket orders will appear here with their status and total.',
    'اضغط أي طلب لعرض تفاصيله وتتبعه إن كان جارياً.':'Tap any order to see its details and track it if it is in progress.',
    'لا معاملات بعد':'No transactions yet','أي شحن أو خصم أجرة من محفظتك سيظهر هنا فور حدوثه.':'Any wallet top-up or fare deduction will appear here as soon as it happens.',
    'رصيد المحفظة':'Wallet balance','سجل المعاملات':'Transaction history','شحن محفظة':'Wallet top-up','استرداد':'Refund',
    'أجرة رحلة':'Ride fare','مكافأة':'Bonus','خصم الكوبون':'Promo discount','تعديل من الإدارة':'Admin adjustment','معاملة':'Transaction',
    'المحفظة تبدأ من صفر. الشحن يتم عبر إدارة وصلني، وسيُتاح الدفع بالبطاقة هنا عند تفعيل بوابة الدفع — لا توجد وسيلة شحن ذاتي حالياً.':'Your wallet starts at zero. Top-ups are handled by Wassalni admin, and card payment will be available here once the payment gateway is enabled — there is no self top-up yet.',
    'أماكنك المحفوظة':'Your saved places','لا أماكن مفضلة بعد':'No favourite places yet',
    'احفظ بيتك وعملك وأماكنك المتكررة لتطلب بلمسة واحدة.':'Save home, work and frequent places to order in one tap.',
    'إضافة مكان':'Add a place','اسم مختصر (اختياري)':'Short name (optional)','مثال: البيت، العمل، بيت الأهل':'e.g. Home, Work, Parents’ house',
    'البيت':'Home','العمل':'Work','حذف':'Delete','حُفظ المكان في مفضلتك':'Place saved to your favourites',
    'راسل فريق الدعم':'Message the support team','اكتب مشكلتك أو استفسارك وسيرد عليك فريق وصلني. تظهر حالة رسائلك أسفل هذه الصفحة.':'Write your problem or question and the Wassalni team will reply. Your message status appears below.',
    'اكتب رسالتك هنا…':'Write your message here…','رسائلي السابقة':'My previous messages','لا رسائل سابقة':'No previous messages',
    'رسائلك إلى الدعم وحالتها ستظهر هنا.':'Your support messages and their status will appear here.','رد فريق الدعم:':'Support team reply:',
    'وصلت رسالتك إلى فريق الدعم':'Your message reached the support team','عضو منذ':'Member since',
    'سلامتك أولاً':'Your safety first',
    'قبل الركوب تأكد من لوحة السيارة واسم السائق كما يظهران في التطبيق، وشارك تفاصيل رحلتك مع من تثق به من زر «مشاركة» أثناء الرحلة.':'Before getting in, check the plate and driver name match the app, and share your ride details with someone you trust using Share during the ride.',
    'اللغة':'Language','تغيير اللغة':'Change language',
    'أدخل اسمك':'Enter your name','أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً':'Enter a valid Iraqi phone number starting with 07 (11 digits)',
    'كلمة السر قصيرة، يجب أن تكون 6 أحرف على الأقل':'Password is too short — at least 6 characters',
    'أدخل كود التحقق من ٦ أرقام الذي وصلك':'Enter the 6-digit code you received','أرسلنا كود التحقق إلى رقم هاتفك':'We sent a verification code to your phone',
    'تم إنشاء حسابك، أهلاً بك في وصلني':'Your account was created — welcome to Wassalni','سجّل دخولك أولاً':'Log in first',
    'انتهت جلستك — سجّل دخولك مجدداً':'Your session ended — log in again','تأخر رد الخادم، حاول مرة أخرى':'The server took too long — try again',
    'حدّد نقطة الانطلاق أولاً':'Set your pickup point first','اختر وجهتك أولاً':'Choose your destination first',
    'الخريطة غير متاحة الآن — تحقق من اتصالك وحدّث الصفحة':'The map is unavailable now — check your connection and refresh',
    'ما لقينا نتائج':'No results found','جرّب اسم حي أو معلم معروف، أو اختر النقطة على الخريطة.':'Try an area or landmark name, or pick the point on the map.',
    'تعذّر البحث الآن':'Search failed','تحقق من اتصالك أو اختر النقطة على الخريطة مباشرة.':'Check your connection or pick the point on the map directly.',
    'بُدّلت نقطتا الانطلاق والوجهة':'Pickup and destination swapped','اختر موعد الانطلاق للرحلة المجدولة':'Choose a departure time for the scheduled ride',
    'اختر موعداً بعد ١٠ دقائق على الأقل من الآن':'Choose a time at least 10 minutes from now',
    'موعد الجدولة السابق مرّ — سنطلب المشوار الآن':'Your scheduled time has passed — we will request the ride now',
    'رصيد المحفظة المتاح لا يكفي لهذه الرحلة — اختر الدفع نقداً':'Your available wallet balance is not enough for this ride — choose cash',
    'رصيد المحفظة المتاح لا يكفي':'Your available wallet balance is not enough',
    'أجرة الانطلاق':'Base fare','المسافة':'Distance','الوقت':'Time','تقريب الأجرة':'Fare rounding','إكمال الحد الأدنى للأجرة':'Minimum fare adjustment',
    'تسعيرة بين المحافظات':'Intercity pricing','مسافة طويلة — تُحسب بتسعيرة بين المحافظات، والسعر ثابت':'Long distance — priced at the intercity rate, fixed price',
    'مفعّلة لهذه المسافة':'applied for this distance','هذا هو السعر النهائي قبل التأكيد — لا مفاجآت عند الوصول.':'This is the final price before confirming — no surprises on arrival.',
    'هذا الرمز غير صالح':'This code is not valid','هذا الرمز غير صالح أو منتهٍ':'This code is invalid or expired',
    'غيّرت الرمز — اضغط «تطبيق» لحساب السعر بالرمز الجديد':'You changed the code — tap Apply to recalculate with the new code',
    'استخدم الرمز عند طلب مشوار':'Use the code when requesting a ride','خصم':'Discount','بحد أقصى':'up to','أول طلب':'First order',
    'عرض ترحيبي:':'Welcome offer:','على أول مشوار أو طلب توصيل':'on your first ride or delivery order',
    'يُطبق تلقائياً عند تأكيد أول طلب — بلا رمز، ولا يجتمع مع رمز خصم مدخل.':'Applied automatically on your first order — no code needed, and it does not combine with an entered promo code.',
    'صالح حتى':'Valid until','مشوارك مجدول':'Your ride is scheduled for','الانطلاق:':'Departure:',
    'أتمم الدفع بسوبر كي ليبدأ البحث عن سائق. جلستك وحسابك محفوظان وستعود هنا بعد الدفع.':'Complete SuperQi payment to start finding a driver. Your session and account are saved and you will return here after payment.',
    'الدفع قيد التأكيد من البوابة…':'Payment is being confirmed by the gateway…','تم الدفع بسوبر كي بنجاح':'SuperQi payment successful',
    'حوّلناك لإتمام الدفع بسوبر كي…':'Redirecting you to complete SuperQi payment…','تعذّر فتح صفحة الدفع الآن — حاول مجدداً':'Could not open the payment page — try again',
    'هل تريد إلغاء هذه الرحلة؟':'Cancel this ride?','أُلغيت الرحلة':'Ride cancelled','تعذّر إنشاء الرحلة':'Could not create the ride',
    'الاتصال بالخادم غير جاهز، لحظة وحاول مجدداً':'Server connection is not ready — wait a moment and try again',
    'قبل سائق رحلتك، تابع موقعه على الخريطة':'A driver accepted — track them on the map','سائقك وصل إلى نقطة الانطلاق':'Your driver arrived at the pickup point',
    'السائق بانتظارك عند نقطة الانطلاق':'The driver is waiting at the pickup point','أنا بانتظارك عند نقطة الانطلاق':'I am waiting at the pickup point',
    'أين أنت الآن؟':'Where are you now?','أين وصلت؟':'Where have you reached?','اتصل بي عند الوصول':'Call me when you arrive',
    'دقيقة وأصل':'One minute and I will be there','أنا بانتظارك عند العنوان':'I am waiting at the address',
    'اكتب رسالتك أولاً':'Write your message first','المراسلة تفتح بعد إسناد سائق لطلبك':'Messaging opens after a courier is assigned to your order',
    'المكالمة متاحة بعد قبول سائق مشوارك':'Calling is available after a driver accepts your ride',
    'المكالمة متاحة بعد إسناد الدلفري لطلبك':'Calling is available after a courier is assigned to your order',
    'مكالمة صوتية داخل التطبيق مع السائق':'In-app voice call with the driver','مكالمة صوتية داخل التطبيق مع الدلفري':'In-app voice call with the courier',
    'اتصال هاتفي بالسائق':'Phone call with the driver','اتصال هاتفي بالدلفري':'Phone call with the courier',
    'نُسخت تفاصيل الرحلة، الصقها لمن تريد':'Ride details copied — paste them anywhere','تعذّرت المشاركة على هذا الجهاز':'Sharing is not available on this device',
    'نُسخ موقعك، أرسله فوراً لمن تثق به':'Your location was copied — send it to someone you trust',
    'نُسخت إحداثيات موقعك':'Your location coordinates were copied','تعذّر النسخ':'Copy failed',
    'كيف كانت رحلتك مع':'How was your ride with','اختر عدد النجوم أولاً':'Choose a star rating first',
    'شكراً لتقييمك، يساعدنا نحسّن الخدمة':'Thanks for your rating — it helps us improve','تعذّر حفظ تقييمك — حاول مجدداً':'Could not save your rating — try again',
    'ادفع الأجرة نقداً للسائق. شكراً لركوبك معنا.':'Pay the fare in cash to the driver. Thanks for riding with us.',
    'خُصمت الأجرة من محفظتك. شكراً لركوبك معنا.':'The fare was deducted from your wallet. Thanks for riding with us.',
    'دُفعت الأجرة بسوبر كي. شكراً لركوبك معنا.':'The fare was paid with SuperQi. Thanks for riding with us.',
    'شكراً لك':'Thank you','نجوم':'stars',
    'اختر مطعماً واطلب — يصلك الطلب مع سائقنا':'Choose a restaurant and order — our courier will bring it to you',
    'اختر متجراً واطلب مقاضيك — توصيل لباب البيت':'Choose a store and order your groceries — delivered to your door',
    'لا مطاعم مسجلة بعد':'No restaurants registered yet','لا متاجر مسجلة بعد':'No stores registered yet',
    'عندما تسجّل الإدارة مطاعم حقيقية بقوائمها ستظهر هنا لتطلب منها.':'When real restaurants with menus are registered, they will appear here for ordering.',
    'عندما تسجّل الإدارة متاجر حقيقية بمنتجاتها ستظهر هنا لتطلب منها.':'When real stores with products are registered, they will appear here for ordering.',
    'جرّب اسماً آخر أو غيّر التصنيف.':'Try another name or change the category.','جرّب اسماً آخر أو غيّر القسم.':'Try another name or change the section.',
    'جرّب اسماً آخر.':'Try another name.','لا نتائج مطابقة':'No matching results','حالة المصدر':'Place status',
    'هذا المكان مغلق الآن — لا يمكن الإضافة حتى يفتح':'This place is closed now — you cannot add items until it opens',
    'لا أصناف في القائمة بعد':'No items on the menu yet','لا منتجات مسجلة بعد':'No products registered yet',
    'عندما تضيف الإدارة الأصناف الحقيقية بأسعارها ستظهر هنا.':'When real items with prices are added, they will appear here.',
    'تعذّر تحميل القائمة':'Could not load the menu','حاول مجدداً بعد قليل.':'Try again shortly.',
    'غير متوفر حالياً':'Currently unavailable','نفدت الكمية':'Out of stock','تبقّى':'left','ملاحظة على هذا الصنف (اختيارية)':'Note for this item (optional)',
    'زيادة':'Increase','إنقاص':'Decrease','سلتك فارغة':'Your cart is empty','ارجع إلى القائمة وأضف ما تريد طلبه.':'Go back to the menu and add what you want.',
    'سلتك فارغة — أضف أصنافاً أولاً':'Your cart is empty — add items first','أكمل الحد الأدنى أولاً':'Reach the minimum order first',
    'الحد الأدنى للطلب':'Minimum order','ينقصك':'you need','بعد':'more',
    'صنف في سلتك أصبح غير متوفر — احذفه للمتابعة':'An item in your cart became unavailable — remove it to continue',
    'هذا الصنف أصبح غير متوفر — احذفه للمتابعة':'This item became unavailable — remove it to continue',
    'احذف الصنف غير المتوفر أولاً':'Remove the unavailable item first','المصدر مغلق الآن':'This place is closed now',
    'اكتب عنوان التوصيل أو حدّد موقعك':'Enter the delivery address or set your location',
    'لم تحدد نقطة على الخريطة بعد — حدّد موقعك أو اختر نقطة ليسهل على السائق الوصول.':'You have not set a map point yet — set your location or pick a point so the courier can reach you easily.',
    'حُدد عنوان التوصيل على الخريطة':'Delivery address set on the map','حُدد موقعك الحالي عنواناً للتوصيل':'Your current location was set as the delivery address',
    'نقطة التوصيل محددة على الخريطة وستصل السائق مع العنوان.':'The delivery point is set on the map and will reach the courier with the address.',
    'رسم التوصيل (مشمول في أسعار المتجر)':'Delivery fee (included in store prices)','مشمول — 0 د.ع إضافية':'Included — 0 IQD extra',
    'جارٍ حساب رسوم التوصيل…':'Calculating the delivery fee…',
    'تعذّر حساب رسوم التوصيل الآن — لا تأكيد قبل معرفة الإجمالي.':'Could not calculate the delivery fee now — no confirmation before knowing the total.',
    'رسم التوصيل تقديري هنا — المجموع النهائي يؤكده الخادم عند إنشاء الطلب ويظهر في التتبع.':'The delivery fee here is an estimate — the server confirms the final total when the order is created and shows it in tracking.',
    'لا يمكن تأكيد الطلب قبل حساب رسوم التوصيل — انتظر لحظة وحاول مجدداً':'You cannot confirm before the delivery fee is calculated — wait a moment and try again',
    'جارٍ إرسال الطلب…':'Sending your order…','تم استلام طلبك':'Your order was received','وصل طلبك — تابع حالته هنا لحظة بلحظة':'Your order arrived — track it here live',
    'إلغاء هذا الطلب؟ الإلغاء متاح قبل إسناد الدلفري إليه.':'Cancel this order? Cancellation is available before a courier is assigned.',
    'هذا الطلب ملغي.':'This order is cancelled.','اكتمل هذا الطلب.':'This order is complete.',
    'سيظهر اسم الدلفري ودراجته وموقعه الحي هنا فور قبوله الطلب.':'The courier name, bike and live location will appear here as soon as they accept.',
    'ملاحظة:':'Note:','التوصيل إلى:':'Delivery to:','مشاركة الحالة':'Share status','نُسخت حالة الطلب، الصقها أين تشاء':'Order status copied — paste it anywhere',
    'تعذّرت مشاركة حالة الطلب':'Could not share the order status','حالة طلبي في وصلني':'My Wassalni order status','طلبك':'Your order',
    'الوصول المتوقع نحو':'Estimated arrival around','زمن التوصيل المتوقع بعد الجاهزية نحو':'Estimated delivery time after it is ready: about',
    'جارٍ البحث في المنتجات والمطاعم والوجهات…':'Searching products, restaurants and destinations…',
    'تعذّر البحث في المطاعم والمنتجات الآن؛ النتائج التالية أماكن فقط':'Restaurant/product search failed; the results below are places only',
    'جرّب اسم منتج أو طبق أو مطعم أو حي آخر — تظهر هنا فقط الأصناف والمطاعم المسجلة فعلياً.':'Try another product, dish, restaurant or area — only actually registered items and restaurants appear here.',
    'نتيجة — اضغط أي نتيجة للذهاب إلى قسمها':'results — tap any result to go to its section','في هذا القسم':'in this section',
    'قسم في':'Section in','أصناف':'items','مطعم':'Restaurant','متجر':'Store','منتج':'Product','طبق':'Dish','قسم':'Section','وجهة':'Destination','وجهة مشوار':'Ride destination',
    'تعذّر تحميل المحفظة':'Could not load your wallet','تعذّر تحميل رحلاتك':'Could not load your rides','تعذّر تحميل طلباتك':'Could not load your orders',
    'تعذّر تحميل رسائلك':'Could not load your messages','تعذّر تحميل سجل المعاملات':'Could not load transactions',
    'تعذّر تحميل الصفحة':'Could not load the page','تعذّر تحميل العروض والإعدادات':'Could not load offers and settings',
    'اضغط لإعادة المحاولة — لا يعني هذا أنه لا عروض':'Tap to retry — this does not mean there are no offers',
    'هذا لا يعني أنه فارغ — حاول مجدداً بعد قليل.':'This does not mean it is empty — try again shortly.',
    'المتاح:':'Available:','محجوز':'reserved','لطلبات/مشاوير جارية':'for ongoing orders/rides',
    'منه محجوز':'Of it, reserved','لطلبات/مشاوير محفظة جارية — المتاح الآن':'for ongoing wallet orders/rides — available now',
    'غُيّرت كلمة السر بنجاح، سجّل الدخول بها الآن':'Password changed successfully — log in with it now',
    'استعادة كلمة السر بالكود غير مفعّلة بعد — تواصل مع الدعم من داخل حسابك أو الإدارة':'Password reset by code is not enabled yet — contact support from your account or admin',
    'جارٍ التحقق من طريقة استعادة كلمة السر…':'Checking the password reset method…',
    'تعذّر التحقق الآن — تحقق من اتصالك وحاول مجدداً':'Could not verify now — check your connection and try again',
    'أرسلنا كود تحقق إلى رقم هاتفك، أدخله ثم أكّد إنشاء الحساب':'We sent a code to your phone — enter it to confirm account creation',
    'تأكيد الكود وإنشاء الحساب':'Confirm code & create account','تأكيد الكود وتغيير كلمة السر':'Confirm code & change password',
    'كلمة السر الجديدة قصيرة، يجب أن تكون 6 أحرف على الأقل':'New password is too short — at least 6 characters',
    'بإنشاء الحساب أنت توافق على':'By creating an account you agree to the','و':'and',
    '، وعلى استخدام رقم هاتفك للتواصل بخصوص رحلاتك وطلباتك.':', and to using your phone number to contact you about your rides and orders.',
    'راكب':'Passenger','ز':'P','ر':'P','س':'D','؟':'?','٠':'0','٦':'6',
  };
  const phrases = Object.entries(D).sort((a,b)=>b[0].length-a[0].length);
  let lang = null;
  try { lang = localStorage.getItem(KEY); } catch {}
  const SKIP = '[data-no-i18n],.chat-msgs,.src-name,.mi-name,.driver-name,.place-name,.hsr-title,#drawerName,#homeGreeting,input,textarea,select,.leaflet-container';
  function translateText(t){
    if(!t || !/[؀-ۿ]/.test(t)) return t;
    let out = t;
    for(const [ar,en] of phrases){ if(out.includes(ar)) out = out.split(ar).join(en); }
    out = out.replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٪/g,'%').replace(/،/g,',').replace(/؟/g,'?');
    return out;
  }
  function translateNode(root){
    if(lang!=='en'||!root) return;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const nodes=[]; while(walker.nextNode()) nodes.push(walker.currentNode);
    for(const n of nodes){
      const p=n.parentElement; if(!p||p.closest(SKIP)) continue;
      const v=translateText(n.nodeValue); if(v!==n.nodeValue) n.nodeValue=v;
    }
    root.querySelectorAll?.('[placeholder],[aria-label],[title]').forEach(el=>{
      if(el.closest(SKIP)&&el.tagName!=='INPUT') return;
      for(const a of ['placeholder','aria-label','title']){
        const v=el.getAttribute(a); if(v){const t=translateText(v); if(t!==v)el.setAttribute(a,t);}
      }
    });
  }
  let observer=null;
  function apply(next){
    lang=next;
    try{localStorage.setItem(KEY,next);}catch{}
    document.documentElement.lang=next==='en'?'en':'ar';
    document.documentElement.dir=next==='en'?'ltr':'rtl';
    document.title=next==='en'?'Wassalni — Rides & Delivery':'وصلني — مشاوير وتوصيل';
    if(next==='en'){
      translateNode(document.body);
      if(!observer){
        observer=new MutationObserver(muts=>{
          for(const m of muts){
            if(m.type==='characterData') translateNode(m.target.parentNode||document.body);
            m.addedNodes?.forEach(n=>{if(n.nodeType===1)translateNode(n);});
          }
        });
        observer.observe(document.body,{childList:true,subtree:true,characterData:true});
      }
    } else if(observer){ observer.disconnect(); observer=null; }
  }
  function showGate(){
    const gate=document.getElementById('langGate'); if(!gate)return;
    gate.classList.remove('hidden');
    gate.querySelectorAll('[data-lang]').forEach(btn=>{
      btn.onclick=()=>{ const chosen=btn.dataset.lang; gate.classList.add('hidden');
        if(chosen==='en') apply('en'); else { apply('ar'); location.reload(); } };
    });
  }
  window.WassalniLang={
    get:()=>lang, apply, showGate,
    init(){
      const btn=document.getElementById('btnLanguage');
      if(btn) btn.addEventListener('click',showGate);
      if(lang==='en'||lang==='ar') apply(lang); else showGate();
    },
  };
})();
