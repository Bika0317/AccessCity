import pytest

from app.etl.common import (
    CoordinateError,
    decode_bytes,
    normalize_address,
    normalize_coordinates,
    normalize_district,
    parse_tristate,
)


def test_decode_big5_and_utf8_bom():
    assert decode_bytes("行政區".encode("cp950")) == ("行政區", "cp950")
    assert decode_bytes("\ufeff行政區".encode("utf-8")) == ("行政區", "utf-8-sig")


def test_coordinates_plain_swapped_and_twd97():
    assert normalize_coordinates("25.0478", "121.517")[:2] == (25.0478, 121.517)
    lat, lng, notes = normalize_coordinates(121.567, 25.033)
    assert (lat, lng) == (25.033, 121.567) and "swapped_lat_lng" in notes
    # 臺北車站附近 TWD97 約 (302000, 2770700)，兩種欄位順序都要能轉
    for a, b in ((2770700, 302000), (302000, 2770700)):
        lat, lng, notes = normalize_coordinates(a, b)
        assert 25.0 < lat < 25.1 and 121.5 < lng < 121.55 and "converted_from_twd97" in notes


@pytest.mark.parametrize("a,b", [(0, 0), ("", "121.5"), ("abc", "1"), (35.0, 139.0)])
def test_coordinates_invalid(a, b):
    with pytest.raises(CoordinateError):
        normalize_coordinates(a, b)


def test_outside_taipei_is_flagged_not_dropped():
    _, _, notes = normalize_coordinates(22.6273, 120.3014)  # 高雄
    assert "outside_taipei" in notes


def test_text_normalization():
    assert normalize_address("台北市中正區　忠孝西路１號") == "臺北市中正區 忠孝西路1號"
    assert normalize_district("中正", None) == "中正區"
    assert normalize_district(None, "臺北市士林區某路") == "士林區"
    assert parse_tristate("有") is True and parse_tristate("無") is False
    assert parse_tristate("") is None and parse_tristate("月台層") is None
