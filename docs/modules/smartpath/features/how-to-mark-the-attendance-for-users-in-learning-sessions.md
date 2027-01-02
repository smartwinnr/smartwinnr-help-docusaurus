---
id: 6106badbb37d837a3d0df896
title: How to Mark the Attendance for Users in Learning Sessions?
description: >-
  If the SmartPath assigned to the trainees has a learning session added to it,
  the editor or instructor should mark attendance for the trainees.
slug: how-to-mark-the-attendance-for-users-in-learning-sessions
sidebar_position: 999
last_update:
  date: 2027-01-02
  author: Sruthi Suresh
customProps:
  roles: [editor, admin, orgadmin, lamadmin, superadmin]
  privilege: smartpaths
tags:
  - smartpath
draft: false
---

> **At a glance** - You can mark attendance for learning sessions from the editor portal, the user view, or by QR code.

If the SmartPath assigned to the trainees has a learning session added to it, the editor or instructor should mark attendance for the trainees. Once you mark attendance, the system updates the learning session status to **Completed** for those users.

You can mark attendance in three ways:

* Editors can mark attendance from the SmartWinnr Editor portal, i.e., [https://app.smartwinnr.com/](https://app.smartwinnr.com/)
* Instructors, whose accounts are available in SmartWinnr with user roles, can mark attendance from the SmartWinnr user view, i.e., SmartWinnr App/Web view
* Attendees can scan the QR code available for the learning session and mark attendance themselves

## When to use this
Use this feature when you need to track attendance for trainees in learning sessions associated with a SmartPath. It helps the system reflect each user’s session completion status accurately.

## How the Editor or Instructor Can Mark Attendance from SmartWinnr Admin Portal

This option is available only if the instructor has an editor role in SmartWinnr.

Follow these steps to mark attendance from the SmartWinnr Editor portal (https://app.smartwinnr.com/):

### 1. Go to the SmartPaths section
Navigate to **Left Menu > Editor > SmartPaths > View All SmartPaths**.

![list spview](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye2rf2v.png)

### 2. Locate the desired SmartPath
From the list of SmartPaths, find the one where you want to mark attendance and click on the Batches marked

![doc](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye2yacf.png)

### 3. Access batches
You will be redirected to this page.

![dviewbatch](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye2u99j.png)

### 4. Mark attendance for learning sessions

If the selected SmartPath has multiple learning sessions, you can mark attendance for each session one by one or upload attendance in bulk for multiple sessions.

#### Option 1: Mark attendance for each session one by one

1. Click the analytics option in the hamburger menu near the batch.

![opytio](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye2yz1o.png)

2. This takes you to the analytics page of the selected batch. On the **Analytics** page, you will find a section with the name of your learning session. Click the **Manage Attendance** icon as shown below.

![It will take you to the analytics page of the selected batch. On the Analytics page, you will find a section with the name of your learning session.](/img/helpscout/editors/how-to-mark-the-attendance-for-users-in-learning-sessions-3.png)

3. This takes you to the **Manage Attendance** page, where you can mark attendance for the users in the selected batch. Here, you can manually select the list of users who attended the learning session.

![It will take you to the Manage Attendance page where you can mark attendance for the users in the selected batch. Here, you can manually select the list of users who attended the learning session.](/img/helpscout/editors/how-to-mark-the-attendance-for-users-in-learning-sessions-4.png)

4. After selecting the users who attended the learning session, click **Save Attendance** to mark attendance as **Present** for the selected users. This changes the status of the learning session to **Completed** for the users whose attendance you marked.

![After selecting the users who attended the learning session, click on the 'Save Attendance' option to mark the attendance as "Present" for selected users.](/img/helpscout/editors/how-to-mark-the-attendance-for-users-in-learning-sessions-5.png)

#### Option 2: Mark attendance for multiple sessions in bulk

Follow these steps to upload attendance in bulk:

1. Click the **upload attendance** icon present in the hamburger menu of the batch for which you want to mark attendance.

![descryuu](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye30sdj.png)

2. This takes you to the following page. Here, you can find the details of the selected batch. Under the **Upload User Data File** section, select the user identifier and download the template to upload attendance for all the sessions available in the SmartPath. You can choose **Email address** when you have the attendees’ email addresses. Alternatively, choose **User identifier** when you have the employee ID or another unique value to identify users in SmartWinnr.

![It will take you to the following page. Here, you can find the details of the batch selected. Under 'Upload User Data File' section, select the user identifier and download the template to upload attendance for all the sessions available in the SmartPath.](/img/helpscout/editors/how-to-mark-the-attendance-for-users-in-learning-sessions-7.png)

3. The downloaded template includes the following columns:

![Downloaded template will have the following columns in it:](/img/helpscout/editors/how-to-mark-the-attendance-for-users-in-learning-sessions-8.png)

* **SmartPath Code (Auto-populated):** Unique code of the SmartPath to which the learning session belongs.
* **Module ID (Auto-populated):** ID of the SmartPath module that contains the learning session.
* **Module Name (Auto-populated):** Name of the SmartPath module for reference.
* **Segment ID (Auto-populated):** ID of the learning session segment within the module.
* **Segment Name (Auto-populated):** Name of the learning session segment for reference.
* **Batch ID (Auto-populated):** Unique identifier of the batch assigned to the SmartPath.
* **Email Address:** Email ID of the learner whose attendance is being updated.
* **Is Present:** Indicates whether the learner attended the session (Yes / No).
* **Is Waiver:** Indicates whether attendance is waived for the learner (Yes / No).
* **Is Applicable:** Indicates whether the learning session applies to the learner (Yes / No).
* **Comment:** Optional remarks or notes related to the learner’s attendance.
* **Attendance Date:** Date on which the attendance was recorded for the learning session.

**Note:** Each learner’s attendance must be recorded in an individual row in the attendance template.

## How Instructors Can Mark Attendance from SmartWinnr User View

If the instructor for the learning session has a user role in SmartWinnr, they can mark the attendance of trainees from their SmartWinnr account in the SmartWinnr Mobile App or SmartWinnr web view ([https://web.smartwinnr.com/](https://web.smartwinnr.com/)).

[Click here](../for-managers/how-to-mark-the-attendance-for-users-in-learning-sessions.md) to learn more about how to mark attendance from the SmartWinnr app/web view.

## How Learners Can Mark Attendance Themselves

Attendees can scan the QR code available for the learning session and mark attendance themselves. The instructor or editor can share the QR code for each session with learners. Learners can scan the QR code using the **scanner option** available within the SmartPath in **User View**.

[Click here](../for-managers/how-to-mark-the-attendance-for-users-in-learning-sessions.md) to learn more about how learners can mark attendance from the SmartWinnr app/web view.

### How Editors Can Download the QR Code for Each Learning Session

1. Go to **Left Menu > Editor > SmartPaths > View All SmartPaths**.

2. From the list of SmartPaths, locate the one where you want to mark attendance.

To generate a QR code, follow these steps:

1. Open the required SmartPath.
2. Navigate to the **Batches** section.
3. Go to the **Live Sessions** section.
4. Here, you will find two options:
   - **Make QR Codes**: Click this to generate the QR code.
   - **Download combined QR Code**: Single QR code for both sessions. Click this to download the generated QR code.

![mark attndence](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye1x3is.png)

You can click the button you need, and the system asks whether to make a QR code for each session, the session you pick, or all sessions together. You can select whichever option you need.

![sessionqrcode](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye21lbn.png)

You can select either option based on your requirement.

After QR code generation, you can download the QR code from near each session details.

![qr code](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye26c78.png)

5. Go to the learning session details. Against each learning session, you can find the option to **download the QR code under the Action column** for the session. You can download the QR as a PDF or image file, as per your requirement.

6. You can download the QR as a PDF or image file, as per your requirement.

![how ro view](/img/helpscout/authored/how-to-mark-the-attendance-for-users-in-learning-sessions-mye288kb.png)

## Tips

- Use the editor portal when you want to mark attendance directly for a batch.
- Use the bulk upload option when you need to record attendance for multiple sessions at once.
- Use **Email address** when learner email addresses are available.
- Use **User identifier** when you have an employee ID or another unique identifier.

## Things to know

:::note
Each learner’s attendance must be recorded in an individual row in the attendance template.
:::

:::note
The **Save Attendance** action marks selected users as **Present** and updates their learning session status to **Completed**.
:::

:::note
Learners can use the **scanner option** in **User View** to mark attendance with a QR code.
:::