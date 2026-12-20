TPE_MAIN = {"lat": 25.0478, "lng": 121.5170}  # 測試甲運動中心的位置


def test_health(client):
    assert client.get("/api/health").json()["status"] == "ok"


def test_nearby_sorted_by_backend_distance(client):
    r = client.get("/api/facilities/nearby", params={**TPE_MAIN, "radius_m": 5000})
    assert r.status_code == 200
    items = r.json()["items"]
    d = [x["distance_m"] for x in items]
    assert d == sorted(d) and d[0] == 0
    assert all(x["distance_m"] <= 5000 for x in items)
    assert all(x["is_test_data"] for x in items)


def test_nearby_radius_and_type_filters(client):
    small = client.get("/api/facilities/nearby", params={**TPE_MAIN, "radius_m": 100}).json()
    assert small["count"] == 2  # 甲中心 1 樓、3 樓
    mrt = client.get("/api/facilities/nearby", params={**TPE_MAIN, "radius_m": 5000, "type": "mrt_station"}).json()
    assert mrt["count"] >= 1 and {x["type"] for x in mrt["items"]} == {"mrt_station"}


def test_nearby_validation(client):
    assert client.get("/api/facilities/nearby", params={**TPE_MAIN, "radius_m": 99999}).status_code == 422
    assert client.get("/api/facilities/nearby", params={"lat": 91, "lng": 121.5}).status_code == 422
    assert client.get("/api/facilities/nearby", params={**TPE_MAIN, "type": "spaceship"}).status_code == 422


def test_list_search_normalizes_tai(client):
    r = client.get("/api/facilities", params={"q": "台北市大安區"}).json()
    assert r["total"] == 1 and r["items"][0]["name"] == "測試乙公園"


def test_list_excludes_test_data_when_asked(client):
    assert client.get("/api/facilities", params={"include_test_data": "false"}).json()["total"] == 0


def test_detail_and_404(client):
    first = client.get("/api/facilities", params={"type": "mrt_station"}).json()["items"][0]
    d = client.get(f"/api/facilities/{first['id']}", params=TPE_MAIN).json()
    assert d["source"]["dataset_url"].startswith("https://data.taipei/")
    assert d["status"] == "unknown" and d["status_label"] == "狀態未知"
    assert d["distance_m"] is not None
    assert client.get("/api/facilities/999999").status_code == 404


def test_geojson_sources_overview(client):
    g = client.get("/api/facilities/geojson").json()
    assert g["type"] == "FeatureCollection" and len(g["features"]) == 9
    lng, lat = g["features"][0]["geometry"]["coordinates"]
    assert 121 < lng < 122 and 24 < lat < 26
    s = client.get("/api/sources").json()
    assert {x["last_sync_status"] for x in s} == {"success"}
    o = client.get("/api/analytics/overview").json()
    assert o["total_active"] == 9 and o["has_test_data"] is True


def test_ai_stub_is_honest(client):
    r = client.post("/api/ai/chat", json={"message": "附近有無障礙廁所嗎"})
    assert r.status_code == 503
