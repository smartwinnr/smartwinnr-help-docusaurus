---
id: set-up-automatic-enrollment-through-the-coaching-link
title: "Set Up Automatic Enrollment Through the Coaching Link"
description: "Let learners who open a coaching from your LMS enroll automatically and get a coach, without assigning each learner by hand."
slug: set-up-automatic-enrollment-through-the-coaching-link
sidebar_position: 251
last_update:
  date: 2026-12-08
  author: release-pipeline@smartwinnr.com
customProps:
  owner: sai.charanreddyt@smartwinnr.com
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
tags: ["video-coaching", "integration", "settings"]
draft: true
---
{/* release-draft: tag=v3.60.98 issue=10085 url=https://git.mobillionlabs.com/quizprompt/newquiz/-/issues/10085 rev=1dcfb479b926 */}
{/* release-update: issue=10085 summary="Adds the new enrollment switch behavior and the View page link placement for LMS coachings." */}

> **At a glance** - When a coaching is delivered through your LMS, you can let eligible learners enroll automatically from the coaching link. SmartWinnr assigns a coach by the rule you choose, and completion still goes back to your LMS.

If you deliver coachings through an LMS, learners can start them from a link inside the LMS. With automatic enrollment turned on, any eligible learner who opens that link is enrolled right away. You can also choose how SmartWinnr assigns a coach for each learner.

## When to use this

Use automatic enrollment when you want to:

- Offer a coaching in your LMS catalog without assigning every learner first.
- Assign a coach automatically, such as a learner's manager.
- Keep completion tracking in your LMS for every learner.

## Before you start

- The coaching must be connected to your LMS. In the coaching settings, **Integrate with xApi** must be turned on.
- You need permission to edit the coaching.
- Automatic enrollment is not available for coachings that are part of a SmartPath.

## Steps

### 1. Open the coaching
1. Go to **Coaching > Video Coaching > View Coaching**.
2. Select the coaching you deliver through your LMS.
3. Click **Edit**.

### 2. Check the integration setting
Scroll to **Extras and integrations**. Under **Integrations**, make sure **Integrate with xApi** is turned on.

### 3. Turn on enrollment through the link
Under **Self Registration**, turn on **Allow Enrollment Through the Coaching Link**. The switch is off by default, and the coach assignment options appear below it.

![Self Registration group with the setting turned on](/img/helpscout/authored/authored-mxej4g7e.png)

### 4. Choose how coaches are assigned
Under **Assign Registration Coaches**, choose who coaches each learner who enrolls:

| Option | Who coaches the learner |
|---|---|
| **Use Default Coach Only** | One coach for every learner who enrolls. |
| **Use Named Coaches Only** | The coaches you list under **Named Coaches**. |
| **Use Their Manager** | The learner's manager. |
| **Use Their Manager and Named Coaches** | The learner's manager plus the coaches you list under **Named Coaches**. |

Only active editors and managers can be named coaches.

### 5. Set a backup coach
Click **More Options**.

- With **Use Default Coach Only**, choose the coach under **Coach for All Registrants**.
- With any other option, choose a **Fallback Coach**.

If you leave this field empty, SmartWinnr uses the virtual coach or the coaching's creator.

### 6. Limit enrollment by sub-division
To accept learners from certain teams only, turn on **Limit by Sub-Division** and choose the sub-divisions. Leave it off to accept any learner in the coaching's division.

### 7. Save the coaching
Click **Save**.

### 8. Copy the coaching link
1. Open the coaching's **View** page.
2. Next to **Allow Enrollment Through the Coaching Link**, click the **Copy Coaching Link** icon.
3. Paste the link into the coaching activity in your LMS.

![View page with the setting and the Copy Coaching Link icon](/img/helpscout/authored/authored-mxej4m4k.png)

Learners who open the link from the LMS are enrolled automatically and can start the coaching.

## Tips

- Choose **Use Their Manager** when managers should coach their own team members.
- Use **Limit by Sub-Division** to keep a coaching for one team, even when every learner can see it in the LMS.
- Test the link with a learner who is not assigned yet.

## Things to know

:::note
The setting is off by default. Existing LMS coachings keep working until you turn it on.
:::

:::note
When you duplicate a coaching, the copy starts with this setting off. Turn it on again on the copy if you need it.
:::

:::note
On coachings that are not connected to an LMS, use **Allow Self Registration** instead to let learners enroll through the coaching link.
:::

If a learner cannot start the coaching from the link, they may see one of these messages:

| Message the learner sees | What it means | What to do |
|---|---|---|
| Coaching is not assigned to you. Please contact administrator! | Automatic enrollment is off, and the learner is not assigned. | Turn on **Allow Enrollment Through the Coaching Link**, or assign the learner. |
| You do not have access to this coaching session. | The learner is outside the coaching's division, or outside the sub-divisions you chose. | Check the coaching's division and **Limit by Sub-Division**. |
| This coaching session is not available yet. | The coaching is not active yet. | Check the coaching's start date and status. |
| This coaching session has ended. | The coaching's end date has passed. | Extend the end date if learners still need it. |
| Your profile is missing a team assignment, so this session cannot be started. | The learner's profile has no sub-division. | Add the learner to a sub-division in their user profile. |
| Only learners can register for a coaching session. | The account opening the link is not a learner account. | Open the link with a learner account. |
| No coach could be assigned to you for this session. | No coach matched the rule you chose. | Choose a **Fallback Coach** under **More Options**. |

:::note
On the **View** page, the **Copy Coaching Link** buttons appear next to **Allow Enrollment Through the Coaching Link**.
:::

:::note
When a learner opens the coaching link from the LMS, SmartWinnr enrolls the learner as a participant and sends completion back to the LMS through xApi.
:::