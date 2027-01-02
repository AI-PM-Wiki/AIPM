---
tags: [停车场, 车位分配]
description: 设计一个可以停放摩托车、小汽车和公共汽车的多层停车场。根据车型判断车位是否合适，为公共汽车寻找连续五个大型车位，并用 Python 描述车辆、车位、楼层和停车场各自的职责。
---

## 约束和假设

**需要支持哪些车辆？** 摩托车、小汽车和公共汽车。

**不同车型占用车位的情况一样吗？** 不一样。

| 车位类型 | 可以停放的车辆 |
| --- | --- |
| 摩托车车位 | 摩托车 |
| 紧凑型车位 | 摩托车、小汽车 |
| 大型车位 | 摩托车、小汽车 |

如果有连续 5 个大型车位，还可以停放一辆公共汽车。

**停车场有多层吗？** 有。

## 参考解答

`parking_lot.py` 中查找连续车位、安排车辆停放和移走车辆的具体实现留给读者。

```python
from abc import ABCMeta, abstractmethod
from enum import Enum


class VehicleSize(Enum):

    MOTORCYCLE = 0
    COMPACT = 1
    LARGE = 2


class Vehicle(metaclass=ABCMeta):

    def __init__(self, vehicle_size, license_plate, spot_size):
        self.vehicle_size = vehicle_size
        self.license_plate = license_plate
        self.spot_size = spot_size
        self.spots_taken = []

    def clear_spots(self):
        for spot in self.spots_taken:
            spot.remove_vehicle(self)
        self.spots_taken = []

    def take_spot(self, spot):
        self.spots_taken.append(spot)

    @abstractmethod
    def can_fit_in_spot(self, spot):
        pass


class Motorcycle(Vehicle):

    def __init__(self, license_plate):
        super(Motorcycle, self).__init__(VehicleSize.MOTORCYCLE, license_plate, spot_size=1)

    def can_fit_in_spot(self, spot):
        return True


class Car(Vehicle):

    def __init__(self, license_plate):
        super(Car, self).__init__(VehicleSize.COMPACT, license_plate, spot_size=1)

    def can_fit_in_spot(self, spot):
        return spot.spot_size in (VehicleSize.LARGE, VehicleSize.COMPACT)


class Bus(Vehicle):

    def __init__(self, license_plate):
        super(Bus, self).__init__(VehicleSize.LARGE, license_plate, spot_size=5)

    def can_fit_in_spot(self, spot):
        return spot.spot_size == VehicleSize.LARGE


class ParkingLot(object):

    def __init__(self, num_levels):
        self.num_levels = num_levels
        self.levels = []

    def park_vehicle(self, vehicle):
        for level in self.levels:
            if level.park_vehicle(vehicle):
                return True
        return False


class Level(object):

    SPOTS_PER_ROW = 10

    def __init__(self, floor, total_spots):
        self.floor = floor
        self.num_spots = total_spots
        self.available_spots = 0
        self.parking_spots = []

    def spot_freed(self):
        self.available_spots += 1

    def park_vehicle(self, vehicle):
        spot = self._find_available_spot(vehicle)
        if spot is None:
            return None
        else:
            self._park_starting_at_spot(spot, vehicle)
            return spot

    def _find_available_spot(self, vehicle):
        """查找能停放这辆车的空位，找不到就返回 None。"""
        ...

    def _park_starting_at_spot(self, spot, vehicle):
        """从 spot.spot_number 开始，占用 vehicle.spot_size 个车位。"""
        ...


class ParkingSpot(object):

    def __init__(self, level, row, spot_number, spot_size, vehicle_size):
        self.level = level
        self.row = row
        self.spot_number = spot_number
        self.spot_size = spot_size
        self.vehicle_size = vehicle_size
        self.vehicle = None

    def is_available(self):
        return self.vehicle is None

    def can_fit_vehicle(self, vehicle):
        if self.vehicle is not None:
            return False
        return vehicle.can_fit_in_spot(self)

    def park_vehicle(self, vehicle): ...
    def remove_vehicle(self, vehicle): ...
```

## 来源说明

译自 [Donne Martin](https://github.com/donnemartin) 编写的 [Design a parking lot](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/parking_lot/parking_lot.ipynb)。[Python 源文件](https://github.com/donnemartin/system-design-primer/blob/master/solutions/object_oriented_design/parking_lot/parking_lot.py)与笔记本采用 [CC BY 4.0](../22-credits.md#许可) 许可。查阅于 2027 年 1 月 2 日，原始代码以官方页面为准。
