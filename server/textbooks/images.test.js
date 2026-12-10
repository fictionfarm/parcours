// @vitest-environment node
import { expect, it } from 'vitest'
import { extractPage } from '../../scripts/content/textbooks/layout.mjs'

it('exports original image boxes from classes and bottom coordinates, excluding tiny ornaments', () => {
  const page = extractPage(`<html><head><meta name="viewport" content="width=600,height=800"><style>.w{width:180px}.h{height:120px}.x{left:25px}.y{bottom:100px}.small{width:30px;height:30px}.thin{width:39px;height:80px}</style></head><body><div class="pc"><img class="bi w h x y" src="images/photo.jpg"><img class="bi small" src="ornament.png"><img class="bi thin" src="strip.png"><img src="widget.png"></div></body></html>`)
  expect(page.images).toEqual([{ src: 'images/photo.jpg', bbox: { x: 25, y: 580, width: 180, height: 120 } }, { src: 'strip.png', bbox: { x: 0, y: 0, width: 39, height: 80 } }])
})
it('handles nested positioned parents, top coordinates and transformed images', () => {
  const page = extractPage(`<meta name="viewport" content="width=600,height=800"><div class="pc"><div style="left:20px;bottom:50px;width:400px;height:300px"><img class="bi" src="one.jpg" style="left:10px;bottom:20px;width:100px;height:80px;transform:matrix(2,0,0,2,0,0);transform-origin:0px 0px"></div><img class="bi" src="two.jpg" style="left:60px;top:70px;width:80px;height:40px"></div>`)
  expect(page.images).toEqual([{ src: 'one.jpg', bbox: { x: 30, y: 650, width: 200, height: 160 } }, { src: 'two.jpg', bbox: { x: 60, y: 70, width: 80, height: 40 } }])
})
it('excludes backgrounds over half of the page area, after transforms, but retains the exact half-area boundary', () => {
  const page = extractPage(`<meta name="viewport" content="width=600,height=800"><div class="pc">
    <img class="bi" src="full.jpg" style="width:600px;height:800px">
    <img class="bi" src="just-over.jpg" style="width:301px;height:800px">
    <img class="bi" src="scaled.jpg" style="width:300px;height:400px;transform:matrix(2,0,0,2,0,0)">
    <img class="bi" src="half.jpg" style="width:300px;height:800px">
    <img class="bi" src="photo.jpg" style="width:180px;height:120px">
  </div>`)
  expect(page.images.map((image) => image.src)).toEqual(['half.jpg', 'photo.jpg'])
})
it('allows a page to have no image hotspots when its only image is a large background', () => {
  const page = extractPage('<meta name="viewport" content="width=1509,height=2048"><div class="pc"><img class="bi" src="background.jpg" style="width:1245px;height:2048px"></div>')
  expect(page.images).toEqual([])
})
