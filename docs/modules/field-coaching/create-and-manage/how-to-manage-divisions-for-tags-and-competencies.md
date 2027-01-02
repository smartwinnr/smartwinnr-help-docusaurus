---
id: how-to-manage-divisions-for-tags-and-competencies
title: "How to manage divisions for tags and competencies"
description: "Limit child tags and competencies to specific divisions, and control which tags appear in SmartPath and field coaching."
slug: how-to-manage-divisions-for-tags-and-competencies
sidebar_position: 277
last_update:
  date: 2026-12-07
  author: release-pipeline@smartwinnr.com
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: [field-coaching]
draft: true
---
{/* release-draft: tag=v3.60.96 issue=10067 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10067 rev=35226e819932 */}
{/* release-update: issue=10067 summary="New article" */}

Tags and competencies can inherit division access from their parent, or use a narrower set of divisions. You can also control which tags appear in SmartPath and field coaching based on business unit.

Use this when you need tighter division control below the top level. It also helps when a business unit should only see a subset of available tags.

## When to use this

Use this when you want to:

- Limit a child tag or competency to only some of its parent’s divisions
- Keep a child aligned with the same divisions as its parent
- Choose tags for SmartPath or field coaching based on business unit
- Update tags and competencies through CSV import or export

## Steps

### 1. Open the item you want to edit
Go to **Tag Management** or **Competency Management**, then open a tag or competency below the top level. Select **Edit**.

![Open a tag or competency below the top level, then choose Edit and go to Divisions](/img/helpscout/authored/tag-competency-edit-divisions.png)

### 2. Set its divisions
Open **Divisions** and choose either **Same as** the parent or **Only these divisions**. If you choose **Only these divisions**, select from the divisions the parent is available in.

### 3. Save your changes
Select **Save** to apply the division settings.

### 4. Choose a business unit first
On a SmartPath or field coaching, choose the business unit before you pick tags. The **Tags** picker then shows only the tags available for that business unit.

## Things to know

:::note
A child tag or competency can only use divisions that its parent already has.
:::

:::warning
If you narrow a parent too far, any child that would end up with no divisions is refused.
:::

:::note
When you move a tag or competency, it keeps its divisions if they still fit the new parent. Otherwise, it inherits the new parent’s divisions.
:::

:::note
CSV import and export include divisions on child rows.
:::

:::note
If you do not see this feature, contact SmartWinnr support.
:::