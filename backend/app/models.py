import enum


class FacilityType(str, enum.Enum):
    public_toilet = "public_toilet"  # 公共廁所
    accessible_toilet = "accessible_toilet"  # 無障礙廁所
    drinking_fountain = "drinking_fountain"  # 公共飲水機
    mrt_station = "mrt_station"  # 捷運車站無障礙設施
    accessible_elevator = "accessible_elevator"  # 無障礙電梯
    accessible_parking = "accessible_parking"  # 無障礙停車位
    family_toilet = "family_toilet"  # 親子廁所
    accessible_ramp = "accessible_ramp"  # 無障礙坡道（人行道、捷運出口）
    park_entrance = "park_entrance"  # 公園無障礙出入口
    market_accessible = "market_accessible"  # 市場無障礙設施
    aed = "aed"  # AED
    water_refill = "water_refill"  # 友善補水店家


class FacilityStatus(str, enum.Enum):
    normal = "normal"  # 正常
    abnormal = "abnormal"  # 異常
    maintenance = "maintenance"  # 維修中
    suspended = "suspended"  # 暫停使用
    unknown = "unknown"  # 狀態未知
