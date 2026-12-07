# A Meal Series is a rule; a repeat is stored only once someone acts on it

Replaces [ADR 0004](0004-meal-series-repeats-are-real-meals.md).

ADR 0004 created each repeat ahead of time as an ordinary Meal row inside the planner's two weeks, with a "created up to" date on the series that only moved forward. Rows were then written whenever a screen opened, from the device's date: a device whose clock was far ahead moved that date into the future, and from then on no repeats were created for the real weeks, on any device, with nothing saying why.

A Meal Series is now a rule, stored the way calendars store repeating events: dated versions of its settings (days, hour, name, Untracked, slots' Slot Categories), each in force from a day on, and a mark for each day a repeat was deleted on its own. Its repeats are calculated from the rule whenever Meals are read, and every screen reads stored Meals and calculated repeats through one shared function. A repeat is written as a Meal row only when someone acts on that one repeat (Confirm, Skip, food, a slot change, Edit Meal "only this one"), in the same transaction as the action, and a unique (series, day) index keeps two actions at once to one row. A change made from a Meal dated D ("this and all following", "Repeat on") adds a version from D, so the repeats before D stay as they were.

Reading never writes, so opening a screen changes nothing, and a wrong device clock can do no lasting damage to repeats: the viewer's date only decides what is shown, never what is stored. Calculated repeats start from the Monday of the viewer's last week; older days are never asked about, as Jeeves is a day-to-day companion for Meals and Stock rather than a full record.

The cost is that every place that reads Meals must take calculated repeats in, and every action on a Meal must accept a calculated repeat by its made-up id and write its row first.
