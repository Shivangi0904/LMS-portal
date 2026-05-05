const express = require('express');
const { authMiddleware, facultyMiddleware } = require('../middleware/auth');
const Assignment = require('../models/Assignment');
const Classroom = require('../models/Classroom');

const router = express.Router();

// Faculty: Create assignment
router.post('/create', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const { title, description, deadline, classroomId } = req.body;
    
    const classroom = await Classroom.findById(classroomId);
    if (!classroom) {
      return res.status(404).json({ message: 'Classroom not found' });
    }

    if (classroom.faculty.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Not authorized for this classroom' });
    }

    const assignment = new Assignment({
      title,
      description,
      deadline,
      classroom: classroomId
    });

    await assignment.save();
    res.json(assignment);
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

// Get assignments for a classroom
router.get('/classroom/:classroomId', authMiddleware, async (req, res) => {
  try {
    const classroom = await Classroom.findById(req.params.classroomId);
    if (!classroom) {
      return res.status(404).json({ message: 'Classroom not found' });
    }

    // Check if user is part of the classroom
    if (classroom.faculty.toString() !== req.user.id && !classroom.students.includes(req.user.id)) {
      return res.status(403).json({ message: 'Not enrolled in this classroom' });
    }

    const assignments = await Assignment.find({ classroom: req.params.classroomId }).sort({ deadline: 1 });
    res.json(assignments);
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

// Get specific assignment
router.get('/:id', authMiddleware, async (req, res) => {
  try {
    const assignment = await Assignment.findById(req.params.id).populate('classroom');
    if (!assignment) {
      return res.status(404).json({ message: 'Assignment not found' });
    }
    res.json(assignment);
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

// Faculty: Edit assignment
router.put('/:id/edit', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const { title, description, deadline } = req.body;
    let assignment = await Assignment.findById(req.params.id).populate('classroom');
    
    if (!assignment) {
      return res.status(404).json({ message: 'Assignment not found' });
    }
    
    if (assignment.classroom.faculty.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    assignment.title = title || assignment.title;
    assignment.description = description || assignment.description;
    assignment.deadline = deadline || assignment.deadline;

    await assignment.save();
    res.json(assignment);
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

// Faculty: Delete assignment
router.delete('/:id/delete', authMiddleware, facultyMiddleware, async (req, res) => {
  try {
    const assignment = await Assignment.findById(req.params.id).populate('classroom');
    
    if (!assignment) {
      return res.status(404).json({ message: 'Assignment not found' });
    }
    
    if (assignment.classroom.faculty.toString() !== req.user.id) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    await Assignment.findByIdAndDelete(req.params.id);
    res.json({ message: 'Assignment removed' });
  } catch (err) {
    console.error(err.message);
    res.status(500).send('Server error');
  }
});

module.exports = router;
