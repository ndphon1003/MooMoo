package app.moomoo.app.navigation

/**
 * The 23 screens of POC v4 (docs/screens/NN-*.jpg) and where each one lives in the app.
 * A placeholder shows this info until the real UI is built; delete an entry's placeholder, not the entry,
 * when its screen is done, so the catalog stays a map of the app.
 *
 * [isSheet] = a bottom sheet opened on top of another screen. [tasks] = backlog task IDs (GitHub issues).
 */
enum class PocScreen(
    val number: Int,
    val title: String,
    val image: String,
    val feature: String,
    val tasks: List<String>,
    val isSheet: Boolean = false,
) {
    Home(1, "Trang chủ", "01-trang-chu.jpg", "dashboard", listOf("DS-01", "DS-02", "GR-01", "DB-01")),
    Group(2, "Trang nhóm", "02-trang-nhom.jpg", "groups", listOf("GR-01", "CP-01", "CP-05", "DB-01")),
    GroupChat(3, "Chat nhóm", "03-chat-nhom.jpg", "plans", listOf("CP-04", "CP-05")),
    GroupInfo(4, "Thông tin nhóm", "04-thong-tin-nhom.jpg", "groups", listOf("GR-02", "GR-03", "GR-04", "GR-05", "GR-06", "US-02")),
    PlanChat(5, "Plan · Chat (chưa có menu)", "05-plan-chat-chua-co-menu.jpg", "plans", listOf("CP-02", "CP-03")),
    AddMenu(6, "Thêm menu", "06-sheet-them-menu.jpg", "menus", listOf("MN-01", "MN-02", "MN-03", "MN-04"), isSheet = true),
    AskChatPermission(7, "Xin phép đọc chat", "07-sheet-xin-phep-doc-chat.jpg", "orders", listOf("GR-06", "OR-01"), isSheet = true),
    AssistantOrdering(8, "Trợ lý đang lên đơn", "08-tro-ly-dang-len-don.jpg", "orders", listOf("OR-01", "OR-02")),
    AssistantOrderDone(9, "Trợ lý lên đơn xong", "09-tro-ly-len-don-xong.jpg", "orders", listOf("OR-02", "OR-03")),
    DraftOrder(10, "Đơn nháp cần chọn", "10-sheet-don-nhap-can-chon.jpg", "orders", listOf("OR-03", "OR-04", "OR-05", "OR-06", "OR-07"), isSheet = true),
    OrderApproved(11, "Đơn đã duyệt", "11-don-da-duyet.jpg", "orders", listOf("OR-07", "CP-03")),
    ShowCounter(12, "Cho quầy xem", "12-cho-quay-xem.jpg", "orders", listOf("OR-08")),
    BillsEmpty(13, "Plan · Hóa đơn (trống)", "13-tab-hoa-don-trong.jpg", "bills", listOf("BL-01", "BL-08")),
    AddBill(14, "Thêm hóa đơn", "14-sheet-them-hoa-don.jpg", "bills", listOf("BL-01"), isSheet = true),
    ReadingBill(15, "Đang đọc hóa đơn", "15-dang-doc-hoa-don.jpg", "bills", listOf("BL-02", "BL-04")),
    ReconcileBill(16, "Đối soát cần xác nhận", "16-doi-soat-can-xac-nhan.jpg", "bills", listOf("BL-04", "BL-05", "BL-06", "BL-07")),
    Voucher(17, "Voucher", "17-sheet-voucher.jpg", "splits", listOf("SP-01"), isSheet = true),
    BillFinalized(18, "Hóa đơn đã chốt", "18-hoa-don-da-chot.jpg", "bills", listOf("BL-07", "BL-08", "SP-02", "SP-03")),
    RequestPayment(19, "Gửi yêu cầu thanh toán", "19-sheet-gui-yeu-cau-thanh-toan.jpg", "payments", listOf("PM-01"), isSheet = true),
    Debts(20, "Công nợ", "20-cong-no.jpg", "debts", listOf("DB-01", "DB-02", "DB-03", "DB-04")),
    Transfer(21, "Chuyển tiền", "21-sheet-chuyen-tien.jpg", "payments", listOf("PM-02", "US-03"), isSheet = true),
    TransferDone(22, "Chuyển tiền thành công", "22-chuyen-tien-thanh-cong.jpg", "payments", listOf("PM-03", "US-03")),
    ManualBill(23, "Nhập tay hóa đơn", "23-sheet-nhap-tay-hoa-don.jpg", "bills", listOf("BL-03", "BL-08"), isSheet = true),
    ;

    val code: String get() = number.toString().padStart(2, '0')
}
