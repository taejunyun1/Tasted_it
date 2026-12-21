import Vision
import AppKit
import Foundation

// 음식 사진 주체(food subject) 초점 분석기 — 오프라인 큐레이션 도구.
// 카드 크롭의 object-position을 계산하기 위한 입력을 만든다.
// 입력: 이미지 파일 경로. 출력: 한 줄 JSON.
//   foodConf      — Apple Vision 내장 분류기의 "food" 라벨 신뢰도(최대)
//   tablewareConf — "tableware|bowl|plate|utensil" 신뢰도(최대)
//   c             — 객체성 살리언시 최상위 객체 상자 중심 (x,y는 위쪽 기준 0..1)
// 좌표는 이미지 상단 기준 fraction. 런타임·네트워크 의존 없음.

let path = CommandLine.arguments[1]
let url = URL(fileURLWithPath: path)
guard let image = NSImage(contentsOf: url),
      let tiff = image.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff),
      let cgImage = bitmap.cgImage else {
    print("{\"error\":\"decode\"}")
    exit(2)
}

var result: [String: Any] = ["iw": cgImage.width, "ih": cgImage.height]
let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])

let classify = VNClassifyImageRequest()
let objectness = VNGenerateObjectnessBasedSaliencyImageRequest()
do { try handler.perform([classify, objectness]) } catch {
    print("{\"error\":\"perform\"}")
    exit(2)
}

var foodConf: Float = 0
var tablewareConf: Float = 0
for obs in (classify.results ?? []) {
    if obs.identifier == "food" {
        foodConf = max(foodConf, obs.confidence)
    }
    if ["tableware", "bowl", "plate", "utensil"].contains(obs.identifier) {
        tablewareConf = max(tablewareConf, obs.confidence)
    }
}
result["foodConf"] = foodConf
result["tablewareConf"] = tablewareConf

if let obsC = objectness.results?.first as? VNSaliencyImageObservation,
   let boxes = obsC.salientObjects, !boxes.isEmpty {
    let top = boxes[0]
    let r = top.boundingBox
    result["c"] = [
        "x": Double(r.midX),
        "y": 1.0 - Double(r.midY),
        "conf": top.confidence,
        "boxW": Double(r.width),
        "boxH": Double(r.height),
    ]
}

if let data = try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]),
   let line = String(data: data, encoding: .utf8) {
    print(line)
}
